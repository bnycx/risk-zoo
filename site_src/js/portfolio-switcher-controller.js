// public/js/portfolio-switcher-controller.js — 组合切换 / 创建 / 重命名 / 删除的编排层。
//
// 职责：身份与序列守卫、pending 互斥、调用 API client、更新轻量 state、
// 触发既有 scoped 恢复链；不直接渲染 DOM（交 UI 模块），不发组合级估值/风险/优化请求。
// 本页面后续请求始终显式使用自己的 currentPortfolioId，服务器 active 只决定下次 bootstrap。
(function () {
  'use strict';

  var initialized = false;
  var deleteTarget = null;

  function stateApi() { return RZPortfolioSwitcherState; }
  function apiClient() { return RZPortfolioSwitcherApi; }
  function ui() { return RZPortfolioSwitcherUI; }

  function loadSeq() {
    return (typeof authLoadSeq !== 'undefined') ? authLoadSeq : 0;
  }

  function firebaseUser() {
    if (typeof window === 'undefined' || !window.firebase || !window.firebase.auth) return null;
    return window.firebase.auth().currentUser;
  }

  function currentUid() {
    var user = firebaseUser();
    return user ? user.uid : null;
  }

  function matches(uid, seq) {
    return !!uid && currentUid() === uid && seq === loadSeq();
  }

  function tokenFor(user) {
    return user.getIdToken();
  }

  function limitText(max) {
    var line = ui().filled(ui().t('portfolio.switcher.limit', '当前方案最多可保存 {max} 个组合。'),
      { max: max });
    return line + ' ' + ui().t('portfolio.switcher.limitHint', '删除一个现有组合后即可新建。');
  }

  function adoptScope(id, uid, seq) {
    if (typeof RZPortfolioScope === 'undefined') return false;
    return RZPortfolioScope.adoptFromResponse({ portfolio_id: id }, uid, seq, loadSeq());
  }

  function clearVisibleState() {
    if (typeof clearUserVisiblePortfolioForRestore === 'function') {
      clearUserVisiblePortfolioForRestore();
    }
  }

  // 完整 user 对象必须下传：加载链用 user.uid 做 scope adopt / 身份守卫，传 uid 字符串
  // 会让 user.uid 变成 undefined 并 fail closed。guard 是本次切换的身份/期望 ID/
  // sequence 快照（对象），与 authLoadSeq 叠加，不替代身份守卫；由 switchTo 构造。
  function reloadTarget(user, token, id, guard) {
    adoptScope(id, user && user.uid, loadSeq());
    clearVisibleState();
    if (typeof reloadPortfolioForSwitch !== 'function') return Promise.resolve();
    return Promise.resolve(reloadPortfolioForSwitch(user, loadSeq(), token, id, guard))
      .catch(function () {});
  }

  function finishOperation(operation, token) {
    stateApi().finish(operation, token);
    ui().render(stateApi().snapshot());
  }

  function fetchList(token, uid, seq, preserveCurrent) {
    var St = stateApi();
    var startedSeq = St.snapshot().requestSeq;
    return apiClient().listPortfolios(token).then(function (result) {
      if (!matches(uid, seq) || St.snapshot().requestSeq !== startedSeq) return null;
      if (!result.ok || !St.adoptList(result.data, uid, seq, loadSeq())) {
        ui().show(St.snapshot());
        ui().setMessage(ui().t('portfolio.switcher.loadFailed', '组合列表加载失败，请重试。'));
        return null;
      }
      if (preserveCurrent) {
        var previous = preserveCurrent;
        if (St.find(previous)) St.setCurrentOnly(previous, uid, seq);
      }
      ui().show(St.snapshot());
      return St.snapshot();
    }, function () { return null; });
  }

  function bootstrap(token, user, seq) {
    var uid = user && user.uid;
    if (!uid) return Promise.resolve(null);
    return fetchList(token, uid, seq, null).then(function (snapshot) {
      return snapshot ? snapshot.activePortfolioId : null;
    });
  }

  function switchTo(id) {
    var St = stateApi();
    var uid = currentUid();
    if (!uid || !St.find(id)) return Promise.resolve();
    // 有在途切换时，即使目标等于当前 ID 也要重新走完整链：A→B→A 需要最后一次 A
    // 请求作废旧 token，否则 B 的迟到 response 会在最后选择 A 后继续落地。
    if (id === St.snapshot().currentPortfolioId && !St.snapshot().pending) return Promise.resolve();
    var user = firebaseUser();
    if (!user) return Promise.resolve();
    var seq = loadSeq();
    var tokenPromise = user ? tokenFor(user) : Promise.resolve(null);
    return tokenPromise.then(function (token) {
      if (!token || !matches(uid, seq)) return;
      var operation = St.beginSwitch(uid, seq);
      if (!operation) return;
      ui().render(St.snapshot());
      return apiClient().setActivePortfolio(token, id).then(function (result) {
        if (!St.isCurrentToken(operation) || !matches(uid, seq)) return;
        if (!result.ok) {
          finishOperation('switch', operation);
          ui().setMessage(apiClient().message(result));
          return;
        }
        if (!St.adoptCurrent(id, uid, seq)) {
          finishOperation('switch', operation);
          return;
        }
        // guard 契约：plSwitchGuardMatches 读 guard.uid / portfolioId / seq。beginSwitch
        // 返回的 operation 是数字 token（== 自增后的 requestSeq），直接传数字会让三项
        // 守卫读成 undefined 而恒丢弃切换响应 —— A→B→A 第二次点击空白的根因。
        var guard = { uid: uid, portfolioId: id, seq: operation };
        return reloadTarget(user, token, id, guard).then(function () {
          finishOperation('switch', operation);
        });
      });
    }).catch(function () {
      if (St.snapshot().pending) finishOperation('switch', St.snapshot().pending.token);
    });
  }

  function nameError(reason) {
    return ui().t(reason === 'tooLong'
      ? 'portfolio.switcher.nameTooLong' : 'portfolio.switcher.invalidName',
    reason === 'tooLong' ? '组合名称不能超过 40 个字符。' : '请输入有效的组合名称。');
  }

  function validateInput(name, exceptId) {
    var St = stateApi();
    var checked = St.validateName(name);
    if (!checked.ok) {
      ui().setModalError(nameError(checked.reason));
      return null;
    }
    if (St.isDuplicate(checked.normalized, exceptId)) {
      ui().setModalError(ui().t('portfolio.switcher.duplicate', '组合名称已存在，请使用其他名称。'));
      return null;
    }
    return checked;
  }

  function openCreate() {
    var snapshot = stateApi().snapshot();
    if (snapshot.count >= snapshot.maxPortfolios) {
      ui().setMessage(limitText(snapshot.maxPortfolios));
      return;
    }
    ui().setMessage('');
    ui().openModal('create', { count: snapshot.count, max: snapshot.maxPortfolios });
  }

  function openRename(id) {
    var St = stateApi();
    var target = id || St.snapshot().currentPortfolioId;
    if (target !== St.snapshot().currentPortfolioId || !St.find(target)) return;
    ui().setMessage('');
    ui().beginRename(target);
  }

  function openDelete(id) {
    var St = stateApi();
    var snapshot = St.snapshot();
    var target = St.find(id) ? id : snapshot.currentPortfolioId;
    if (!target || snapshot.count <= 1) {
      ui().setMessage(ui().t('portfolio.switcher.lastPortfolio', '不能删除最后一个组合。'));
      return;
    }
    deleteTarget = target;
    ui().setMessage('');
    ui().openModal('delete', {
      count: snapshot.count, max: snapshot.maxPortfolios, name: St.find(target).name,
    });
  }

  function create(name) {
    var St = stateApi();
    var snapshot = St.snapshot();
    if (snapshot.count >= snapshot.maxPortfolios) {
      ui().setMessage(limitText(snapshot.maxPortfolios));
      return Promise.resolve();
    }
    var checked = validateInput(name, null);
    if (!checked) return Promise.resolve();
    var uid = currentUid();
    var seq = loadSeq();
    var user = firebaseUser();
    if (!uid || !user) return Promise.resolve();
    var operation = St.begin('create', uid, seq);
    if (!operation) return Promise.resolve();
    ui().setModalBusy(true);
    return tokenFor(user).then(function (token) {
      return apiClient().createPortfolio(token, checked.name);
    }).then(function (result) {
      if (!St.isCurrentToken(operation) || !matches(uid, seq)) return;
      ui().setModalBusy(false);
      if (!result.ok) {
        if (result.code === 'portfolio_limit_reached') {
          ui().closeModal();
          ui().setMessage(limitText(snapshot.maxPortfolios));
          return tokenFor(user).then(function (refreshToken) {
            return fetchList(refreshToken, uid, seq, snapshot.currentPortfolioId);
          }).then(function () {
            ui().setMessage(limitText(snapshot.maxPortfolios));
          });
        } else if (result.code === 'portfolio_name_conflict') {
          ui().setModalError(ui().t('portfolio.switcher.duplicate', '组合名称已存在，请使用其他名称。'));
        } else {
          ui().setModalError(apiClient().message(result));
        }
        finishOperation('create', operation);
        return;
      }
      St.add(result.data);
      ui().closeModal();
      return tokenFor(user).then(function (nextToken) {
        return reloadTarget(user, nextToken, St.snapshot().currentPortfolioId);
      }).then(function () {
        finishOperation('create', operation);
      });
    }).catch(function () {
      ui().setModalBusy(false);
      if (St.snapshot().pending) finishOperation('create', St.snapshot().pending.token);
    });
  }

  function renameInline(id, raw) {
    var St = stateApi();
    var snapshot = St.snapshot();
    if (id !== snapshot.currentPortfolioId) return Promise.resolve(false);
    var item = St.find(id);
    if (!item) return Promise.resolve(false);
    var checked = St.validateName(raw);
    if (checked.ok && checked.normalized === St.validateName(item.name).normalized) {
      ui().finishInlineRename(id);
      return Promise.resolve(false);
    }
    if (!checked.ok) {
      ui().setMessage(nameError(checked.reason));
      return Promise.resolve(false);
    }
    if (St.isDuplicate(checked.normalized, id)) {
      ui().setMessage(ui().t('portfolio.switcher.duplicate', '组合名称已存在，请使用其他名称。'));
      return Promise.resolve(false);
    }
    var uid = currentUid();
    var seq = loadSeq();
    var user = firebaseUser();
    if (!uid || !user) return Promise.resolve(false);
    var operation = St.begin('rename', uid, seq);
    if (!operation) return Promise.resolve(false);
    return tokenFor(user).then(function (token) {
      return apiClient().renamePortfolio(token, id, checked.name);
    }).then(function (result) {
      if (!St.isCurrentToken(operation) || !matches(uid, seq)) return false;
      if (!result.ok) {
        finishOperation('rename', operation);
        ui().setMessage(apiClient().message(result));
        return false;
      }
      St.rename(id, result.data.name);
      finishOperation('rename', operation);
      return true;
    }).catch(function () {
      if (St.snapshot().pending) finishOperation('rename', St.snapshot().pending.token);
      ui().setMessage(ui().t('portfolio.switcher.operationFailed', '操作失败，请重试。'));
      return false;
    });
  }

  function remove(id) {
    var St = stateApi();
    var snapshot = St.snapshot();
    var target = St.find(id) ? id : snapshot.currentPortfolioId;
    var wasCurrent = target === snapshot.currentPortfolioId;
    if (!target || snapshot.count <= 1) return Promise.resolve();
    var uid = currentUid();
    var seq = loadSeq();
    var user = firebaseUser();
    if (!uid || !user) return Promise.resolve();
    var operation = St.begin('delete', uid, seq);
    if (!operation) return Promise.resolve();
    ui().setModalBusy(true);
    return tokenFor(user).then(function (token) {
      return apiClient().deletePortfolio(token, target);
    }).then(function (result) {
      if (!St.isCurrentToken(operation) || !matches(uid, seq)) return;
      ui().setModalBusy(false);
      if (!result.ok) {
        ui().closeModal();
        deleteTarget = null;
        ui().setMessage(apiClient().message(result));
        finishOperation('delete', operation);
        return;
      }
      St.remove(target);
      ui().closeModal();
      deleteTarget = null;
      var next = result.data && result.data.active_portfolio_id;
      if (!wasCurrent) {
        if (St.adoptCurrent(next, uid, seq)) St.setCurrentOnly(snapshot.currentPortfolioId, uid, seq);
        finishOperation('delete', operation);
        return;
      }
      if (!St.adoptCurrent(next, uid, seq)) {
        finishOperation('delete', operation);
        return;
      }
      return tokenFor(user).then(function (nextToken) {
        return reloadTarget(user, nextToken, next);
      }).then(function () {
        finishOperation('delete', operation);
      });
    }).catch(function () {
      ui().setModalBusy(false);
      deleteTarget = null;
      if (St.snapshot().pending) finishOperation('delete', St.snapshot().pending.token);
    });
  }

  function onConfirm(mode, rawName) {
    if (mode === 'create') return create(rawName);
    if (mode === 'rename') return renameInline(stateApi().snapshot().currentPortfolioId, rawName);
    if (mode === 'delete') return remove(deleteTarget);
    return Promise.resolve();
  }

  function reset() {
    stateApi().clear();
    ui().hide();
    deleteTarget = null;
  }

  function init() {
    if (initialized) return;
    initialized = true;
    ui().init({
      onSwitch: switchTo,
      onCreate: openCreate,
      onDelete: openDelete,
      onCommitRename: renameInline,
      onConfirm: onConfirm,
    });
  }

  var api = Object.freeze({
    init: init, reset: reset, bootstrap: bootstrap, fetchList: fetchList,
    switchTo: switchTo, openCreate: openCreate, openRename: openRename,
    openDelete: openDelete, renameInline: renameInline, onConfirm: onConfirm,
  });

  if (typeof window !== 'undefined') window.RZPortfolioSwitcher = api;
  if (typeof globalThis !== 'undefined') globalThis.RZPortfolioSwitcher = api;
})();
