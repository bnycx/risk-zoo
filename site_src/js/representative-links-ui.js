// public/js/representative-links-ui.js — 证券代表关系（Proxy）职责（统一代理设置入口）。
//
// 职责（严格限定，不扩展）：
//   1. 代表关系纯前端草稿状态：mvRepresentativeLinks / mvRepConfirmedSession
//      （页面会话级；不落库、不新增数据库字段；Oracle 为权威校验层）。
//   2. 合法性校验：validateRepresentativeLinks（中文提示 + 语义码，规则与 Oracle 阶段 1 一致）。
//   3. 统一代理设置入口（本文件核心）：每个持仓行一个 input + datalist 建议 +
//      「添加代理 / 更新代理」按钮 + 已有关系展示 + 删除入口；不再区分「组合内下拉」
//      与「组合外输入框 + 验证按钮」两套 UI。组合内 ticker 走本地快速路径（不调
//      /validate-ticker）；组合外 ticker 复用现有 POST /validate-ticker（validateTickerApi，
//      与额外优化标的同一身份验证能力，不查价格/FX/不下载历史）。验证成功才写入
//      mvRepresentativeLinks 并走现有保存链；provider 验证失败不写状态、不保存、
//      绝不静默回退为原 ticker。
//   4. 一次性确认弹窗：showRepConfirm（防重复提交 + aria-label 动态文案）。
//   5. 代理列可见性：isRepUiEnabled / applyRepColumnVisibility（登录显示 / 游客隐藏）。
//   6. 保存触发：scheduleRepSave（进入 portfolio.js 统一串行保存队列，mvEnqueueSave('proxy')）。
//
// 状态：mvRepresentativeLinks / mvRepConfirmedSession / mvRepExternalVerified（页面会话级）。
// 依赖（仅调用期）：currentUser（主内联脚本登录态，typeof 守卫读取）、getProxyScopeTickers /
//       isAdditionalTicker（主内联脚本）、mvEnqueueSave（portfolio.js）、showMsg（ui-messages.js）、
//       validateTickerFormat / validateTickerApi（optimization-pool-input-ui.js，typeof 守卫）、
//       identityFailureMessage（asset-validation-ui.js，typeof 守卫）、ProxyDebug（可选调试）；
//       读取 mvBasket / canonicalizeMvStockBasket / renderOptimizationTags /
//       renderMvBasket（mv-basket-ui.js 与主内联脚本，typeof 守卫调用）。
// 约束：顶层 classic function declarations + 顶层 let；无 IIFE、无 use strict、
//       无 import/export；不显式写 window；不直接访问 localStorage / sessionStorage /
//       Firebase / timer；不改文案与保存触发顺序。

// ── 证券代表关系：纯前端草稿状态 ──
// mvRepresentativeLinks：{ member: representative }，key 被代表证券、value 代表证券。
// 选择「自身」即删除该 key（不保存 self-link）。Oracle 是权威校验层，前端仅做即时拦截。
let mvRepresentativeLinks = {};
// 当前会话是否已确认过一次「代理关系说明」：确认后同类后续选择不再弹长说明；
// 页面刷新即重置（不落库，不新增数据库字段）。
let mvRepConfirmedSession = false;
// 组合外已验证代表（页面会话级）：{ 归一化 ticker: true }。两个来源：
//   a) 手动输入经 POST /validate-ticker 成功（provider 身份确认；服务端保存时仍会再验一次）；
//   b) 登录恢复时由已保存偏好种子化（seedRepExternalVerifiedFromSaved——能被保存的映射
//      当时必然已通过服务端 provider 身份验证）。
// 仅用于前端作用域判定（校验放行 / 建议展示 / 偏好收集不误清），绝不绕过后端服务端验证。
let mvRepExternalVerified = {};
// 提交锁：组合外验证期间防止重复提交。
let mvRepCustomSubmitting = false;

// 归一化 ticker 是否为「组合外已验证代表」（作用域之外但 provider 身份已确认）。
function isRepExternalVerified(normTicker) {
  const u = String(normTicker == null ? '' : normTicker).trim().toUpperCase();
  return !!(u && mvRepExternalVerified[u]);
}

// 代表值（representative）是否可纳入偏好收集：在持仓作用域内，或为「组合外已验证代表」。
// 抽出为纯 predicate 供 collectPreferencesFromUI 复用，避免在主收集函数复制外部已验证判定分支。
function repValueAllowed(tickSet, vu) {
  return !!tickSet[vu] || (typeof isRepExternalVerified === 'function' && isRepExternalVerified(vu));
}

// 登录恢复 / 偏好应用时由已保存映射种子化外部已验证集合（portfolio.js typeof 守卫调用）。
// 已保存映射必然已通过服务端 provider 身份验证（PUT /preferences 协调层合同），
// 恢复后据此放行，避免 syncRepOptions / collectPreferencesFromUI 误清已保存的外部代理。
function seedRepExternalVerifiedFromSaved(savedLinks) {
  if (!savedLinks || typeof savedLinks !== 'object' || Array.isArray(savedLinks)) return;
  const scope = {};
  if (typeof getProxyScopeTickers === 'function') {
    getProxyScopeTickers().forEach(function (t) { scope[t] = 1; });
  }
  for (const v of Object.values(savedLinks)) {
    const vu = String(v == null ? '' : v).trim().toUpperCase();
    if (vu && !scope[vu]) mvRepExternalVerified[vu] = true;
  }
}

// 仅登录用户可见「代理」列与每行代理控件；游客整列隐藏、不渲染占位单元格、不创建入口。
// currentUser 为 index.html 顶层登录态对象，登录后置真、游客/登出为 null。
function isRepUiEnabled() {
  return !!(typeof currentUser !== 'undefined' && currentUser);
}

// 同步「代理」列表头与各代理单元格的可见性（登录显示 / 游客隐藏）。
// 仅切换 style.display，不改 DOM 结构；游客状态下行内不会创建 .rep-cell（见 addRow 的 isRepUiEnabled 门禁）。
function applyRepColumnVisibility() {
  const th = document.querySelector('th.rep-col');
  if (th) th.style.display = isRepUiEnabled() ? '' : 'none';
  document.querySelectorAll('#inputTbody tr').forEach(function (tr) {
    const cell = tr.querySelector('.rep-cell');
    if (cell) cell.style.display = isRepUiEnabled() ? '' : 'none';
  });
}

// 纯函数校验代表关系（语义与 Oracle 阶段 1 稳定码一致，但返回中文提示而非机器码）。
// 入参 links：{ member: representative }；tickers：当前持仓证券集合；
// externalVerified（可选）：组合外已验证代表集合（mvRepExternalVerified 同构对象）。
// 返回 { ok: true } 或 { ok: false, message: '中文提示', code: '语义码' }。
// 规则：member 须在当前作用域（真实持仓/额外标的）；representative 须在作用域内，
// 或为组合外已验证代表（externalVerified 命中——provider 身份已确认）；
// 不能选自己；禁止双向/任意循环；禁止链（代理同时是被代理）；
// 一个证券只能有一个代理；一个代理可代理任意数量证券；空映射合法；不自动修复/猜测/规范化。
function isExtRepVerifiedInSet(extSet, normTicker) {
  if (!extSet || typeof extSet !== 'object') return false;
  return !!extSet[String(normTicker).toUpperCase()];
}

function validateRepresentativeLinks(links, tickers, externalVerified) {
  if (!links || typeof links !== 'object' || Array.isArray(links)) {
    return { ok: false, message: RZLang.t('portfolio.representative.error.formatInvalid'), code: 'invalid' };
  }
  const tick = {};
  (tickers || []).forEach(function (t) { tick[String(t).toUpperCase()] = 1; });
  const isExtV = function (vu) { return isExtRepVerifiedInSet(externalVerified, vu); };
  const entries = []; // 仅收纳「有效非空」条目
  for (const k of Object.keys(links)) {
    const v = links[k];
    if (typeof k !== 'string' || !k) continue;
    if (typeof v !== 'string' || !v) continue; // 空值 = 不代理，忽略
    const ku = k.toUpperCase(), vu = v.toUpperCase();
    if (!tick[ku] || (!tick[vu] && !isExtV(vu))) {
      return { ok: false, message: RZLang.t('portfolio.representative.error.notInHoldings'), code: 'not_in_holdings' };
    }
    entries.push([ku, vu]);
  }
  // 自环
  for (const e of entries) {
    if (e[0] === e[1]) return { ok: false, message: RZLang.t('portfolio.representative.error.self'), code: 'self' };
  }
  const byMember = {};
  entries.forEach(function (e) { byMember[e[0]] = e[1]; });
  const reps = {};
  Object.keys(byMember).forEach(function (m) { reps[byMember[m]] = 1; });
  // 代理证券同时作为被代理证券（链式/半链）→ 阻断
  for (const r of Object.keys(reps)) {
    if (byMember[r] !== undefined) {
      return { ok: false, message: RZLang.t('portfolio.representative.error.chain'), code: 'chain' };
    }
  }
  // 循环检测：沿 member→rep 行走，重复访问即循环
  for (const start of Object.keys(byMember)) {
    const seen = {};
    let cur = start;
    while (byMember[cur] !== undefined) {
      if (seen[cur]) return { ok: false, message: RZLang.t('portfolio.representative.error.cycle'), code: 'cycle' };
      seen[cur] = 1;
      cur = byMember[cur];
    }
  }
  return { ok: true };
}

// 重建某行 datalist 建议：当前其它持仓（排除自身）；若已保存外部代理不在作用域内但已验证，
// 也追加为建议项（保证已保存外部代理在建议中可见、可选，不被静默丢失）。
// 阶段 H：作用域含真实持仓 + 已确认额外优化标的；额外标的标注由 datalist 简洁呈现，
// 不显示为真实持仓。
function buildRepDatalist(tdRep, currentTicker) {
  if (!tdRep) return;
  const dl = tdRep.querySelector('datalist.rep-dl');
  if (!dl) return;
  const cur = (currentTicker || '').toUpperCase();
  const others = (typeof getProxyScopeTickers === 'function')
    ? getProxyScopeTickers().filter(function (t) { return t !== cur; })
    : [];
  dl.innerHTML = '';
  others.forEach(function (t) {
    const o = document.createElement('option');
    o.value = t;
    dl.appendChild(o);
  });
  const saved = (mvRepresentativeLinks && mvRepresentativeLinks[cur]) || '';
  const savedUp = (saved || '').toUpperCase();
  if (saved && others.indexOf(savedUp) < 0 && isRepExternalVerified(savedUp)) {
    const o = document.createElement('option');
    o.value = savedUp;
    dl.appendChild(o);
  }
}

// 根据当前 member 的映射状态刷新该行控件：已有关系则展示「当前代理」、按钮变为「更新代理」、
// 显示删除入口；无关系则按钮为「添加代理」、隐藏删除入口。统一入口下不再有 select，
// 故不写回 input 值（input 仅作录入框，成功后清空）。
function refreshRepCell(tr, member) {
  if (!tr) return;
  const td = tr.querySelector('.rep-cell');
  if (!td) return;
  const cur = (mvRepresentativeLinks && mvRepresentativeLinks[member]) || '';
  const curUp = (cur || '').toUpperCase();
  const curSpan = td.querySelector('.rep-current');
  if (curSpan) curSpan.textContent = curUp ? (RZLang.t('portfolio.representative.currentPrefix') + curUp) : '';
  const btn = td.querySelector('.rep-action-btn');
  if (btn) {
    btn.textContent = curUp ? RZLang.t('portfolio.representative.update') : RZLang.t('portfolio.representative.add');
    btn.setAttribute('aria-label',
      (curUp ? RZLang.t('portfolio.representative.updateAria') : RZLang.t('portfolio.representative.addAria')) + ' ' + member);
  }
  const del = td.querySelector('.rep-del-btn');
  if (del) del.style.display = curUp ? '' : 'none';
}

// 重建所有行的 datalist、刷新控件，并清理对已失效证券的映射（成员或代表被删/改名时解除）。
// 仅更新前端 draft；登录用户在下一次偏好保存时持久化，游客只保留当前会话。
function syncRepOptions() {
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('rep:syncBefore', { links: ProxyDebug.snapshot(mvRepresentativeLinks), scope: ProxyDebug.snapshot((typeof getProxyScopeTickers === 'function') ? getProxyScopeTickers() : []) });
  const rows = document.querySelectorAll('#inputTbody tr');
  const tick = {};
  // 阶段 H：清理作用域包含真实持仓 + 已确认额外优化标的，避免误删引用额外标的的代理关系
  (typeof getProxyScopeTickers === 'function' ? getProxyScopeTickers() : []).forEach(function (t) { tick[t] = 1; });
  const cleaned = {};
  const validKeys = {};
  if (mvRepresentativeLinks) {
    for (const k of Object.keys(mvRepresentativeLinks)) {
      const v = mvRepresentativeLinks[k];
      const ku = String(k).toUpperCase(), vu = String(v).toUpperCase();
      // 成员必须仍在作用域内；代表在作用域内，或为组合外已验证代表（外部代理不被误清）
      if (tick[ku] && (tick[vu] || isRepExternalVerified(vu)) && ku !== vu) validKeys[ku] = vu;
    }
  }
  rows.forEach(function (tr) {
    const td = tr.querySelector('.rep-cell');
    if (!td) return;
    const member = (td.dataset.ticker || '').toUpperCase();
    buildRepDatalist(td, member);
    if (validKeys[member] !== undefined) cleaned[member] = validKeys[member];
    refreshRepCell(tr, member);
  });
  mvRepresentativeLinks = cleaned;
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('rep:syncAfter', { links: ProxyDebug.snapshot(mvRepresentativeLinks), scope: ProxyDebug.snapshot((typeof getProxyScopeTickers === 'function') ? getProxyScopeTickers() : []) });
  // K4B：Proxy 关系（添加 / 删除 / 恢复）变化后，重新派生并渲染有效优化池。
  // 只做本地派生与 DOM 重绘：不触发 API、不自动优化/估值，避免无限 render 循环。
  // typeof 守卫保证离线测试沙箱（按需抽取函数）与运行时同样安全。
  if (typeof canonicalizeMvStockBasket === 'function') { mvBasket = canonicalizeMvStockBasket(mvBasket); }
  if (typeof renderOptimizationTags === 'function') renderOptimizationTags();
  if (typeof renderMvBasket === 'function') renderMvBasket();
}

// K1B：Proxy 修改绕过普通 600ms 防抖，立即进入统一串行保存队列（proxy 类型）。
// 连续快速修改由协调器合并为「当前 in-flight 后的最新快照」，最终保存最后一次状态。
function scheduleRepSave() {
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('proxy:scheduleRepSave', { links: ProxyDebug.snapshot(mvRepresentativeLinks) });
  if (typeof mvEnqueueSave === 'function') { try { mvEnqueueSave('proxy'); } catch (e) {} }
}

// 行内简短中文提示（不暴露机器码）。
function showRepPrompt(msg, el) {
  // 优先挂到「刚被拒绝的那一行」的 rep-hint（即便 input 已清空，也要给用户可见反馈）；
  // 否则挂到当前有值的第一行；都无则走全局 showMsg 兜底。
  let placed = false;
  if (el) {
    const tr = el.closest ? el.closest('tr') : null;
    if (tr) {
      const hint = tr.querySelector('.rep-hint');
      if (hint) { hint.textContent = msg; placed = true; }
    }
  }
  if (!placed) {
    const rows = document.querySelectorAll('#inputTbody tr');
    rows.forEach(function (tr) {
      const hint = tr.querySelector('.rep-hint');
      if (hint && !placed) { hint.textContent = msg; placed = true; }
    });
  }
  if (!placed && typeof showMsg === 'function') showMsg(msg, 'warn');
}

// 一次性确认弹窗：首次设置时说明代理关系含义。确认→onConfirm；取消→onCancel（不改映射）。
// member = 被代理证券（B），rep = 代理证券（A）。动态 ticker 文本一律经 textContent 写入，绝不经 innerHTML 拼接。
// K1D：确认/取消为原生 button，命中区 ≥42×42px（见 app.css）；aria-label 动态含 member/rep；
// 确认带防重复提交锁（confirmed 守卫 + 保存中禁用）；未选择 representative 时不弹无效确认。
function showRepConfirm(member, rep, onConfirm, onCancel) {
  if (!member || !rep) return; // 未选择 representative → 不允许无效确认（防御）
  const modal = document.getElementById('repConfirmModal');
  if (!modal) { onConfirm(); return; } // 极端缺失时直接应用（不阻塞选择）
  const body = document.getElementById('repConfirmBody');
  if (body) {
    body.textContent = [
      member + RZLang.t('portfolio.representative.relationProxyLabel') + rep,
      RZLang.t('portfolio.representative.body.valuation'),
      RZLang.t('portfolio.representative.body.treemap'),
      RZLang.t('portfolio.representative.body.optimization'),
      RZLang.t('portfolio.representative.body.result'),
      RZLang.t('portfolio.representative.body.allocation'),
      RZLang.t('portfolio.representative.body.resetPrefix') + RZLang.t('portfolio.representative.optionNone') + RZLang.t('portfolio.representative.body.resetSuffix')
    ].join('\n');
  }
  modal.hidden = false;
  const okBtn = document.getElementById('repConfirmOk');
  const cancelBtn = document.getElementById('repConfirmCancel');
  let confirmed = false; // 防重复提交：双击/连点只执行一次 onConfirm（进入统一保存队列）
  const cleanup = function () {
    modal.hidden = true;
    if (okBtn) okBtn.onclick = null;
    if (cancelBtn) cancelBtn.onclick = null;
  };
  if (okBtn) {
    okBtn.disabled = false; // 每次打开重置（保存成功/失败后恢复可用）
    // D2 修复：静态本地化短语 + 动态 ticker（语言中立箭头分隔），ticker 不进入消息资源、非插值、非中文硬编码。
    okBtn.setAttribute('aria-label', RZLang.t('portfolio.representative.aria.confirm') + ' ' + member + ' → ' + rep);
    okBtn.onclick = function () {
      if (confirmed) return;
      confirmed = true;
      okBtn.disabled = true; // 保存中禁用，避免重复提交
      cleanup();
      onConfirm(); // 只进入现有统一 preferences 保存队列（scheduleRepSave → mvEnqueueSave('proxy')）
    };
  }
  if (cancelBtn) {
    cancelBtn.setAttribute('aria-label', RZLang.t('portfolio.representative.aria.cancel'));
    cancelBtn.onclick = function () { cleanup(); if (onCancel) onCancel(); };
  }
}

// ── 统一代理设置入口 ──
// 一个按钮同时承担「添加代理 / 更新代理」：捕获当次 member 与输入 ticker 的不可变快照，
// trim + 大写，先做格式与代理关系结构预校验；ticker 属于当前组合范围 → 本地快速通过，
// 不调用 /validate-ticker；ticker 不属于当前组合范围 → 调用现有 /validate-ticker；
// 验证成功才更新 mvRepresentativeLinks，进入现有 scheduleRepSave / mvEnqueueSave('proxy') 保存流程；
// 验证失败不更新映射、不覆盖旧关系、不触发保存；成功后清空输入；loading 期间禁止重复提交。
// el 可为统一 input 或旧测试桩的 select（二者均具 .value 与 .closest('tr')，向下兼容）。
function onRepChange(el) {
  if (!el) return;
  if (mvRepCustomSubmitting) return; // 验证期间避免重复提交
  const tr = el.closest ? el.closest('tr') : null;
  const td = tr ? tr.querySelector('.rep-cell') : null;
  const cell = td || el;                                // 行内 rep-cell 优先，其次输入框自身
  const member = ((cell.dataset && cell.dataset.ticker) || '').toUpperCase();
  if (!member) return;
  const candidate = (el.value || '').trim().toUpperCase();
  // ProxyDebug 诊断事件：统一入口开始处理（与旧 onRepChange 同一契约，供 ?debug_proxy=1 面板记录）。
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('proxy:onRepChange:before', { member: member, candidate: candidate });
  const memberSnap = member;          // 不可变快照
  // 空输入：无关系时提示；已有关系时不作处理（删除请走删除入口，避免误删）
  if (!candidate) {
    if (!mvRepresentativeLinks[memberSnap]) showRepPrompt(RZLang.t('portfolio.representative.error.emptyInput'), el);
    return;
  }
  // 作用域快照：member 仍必须是当前作用域成员（组合外准入只放宽 representative 一侧）
  const scope = (typeof getProxyScopeTickers === 'function') ? getProxyScopeTickers() : [];
  if (scope.indexOf(memberSnap) < 0) {
    showRepPrompt(RZLang.t('portfolio.representative.error.notInHoldings'), el);
    return;
  }
  // 复用现有 ticker 格式检查（optimization-pool-input-ui 同一函数；恒返回 ok/message 对象）
  if (typeof validateTickerFormat === 'function') {
    const fmt = validateTickerFormat(candidate);
    if (!fmt.ok) {
      showRepPrompt(fmt.message || RZLang.t('portfolio.validation.failure.invalidFormat'), el);
      return;
    }
  }
  // 自代理：输入与该行 ticker 相同 → 拒绝（不发起网络）
  if (candidate === memberSnap) {
    showRepPrompt(RZLang.t('portfolio.representative.error.self'), el);
    return;
  }
  // 组合内快速路径：ticker 在作用域内 → 本地快速通过，不调用 /validate-ticker
  if (scope.indexOf(candidate) >= 0) {
    applyUnifiedRep(memberSnap, candidate, el);
    return;
  }
  // 组合外路径：调用现有 /validate-ticker（与额外优化标的同一身份验证能力；
  // 不为代理查询当前价格或 FX，也不下载历史行情）。完整异步验证与落地交由
  // submitExternalRepresentative 处理（单一职责辅助函数）。
  submitExternalRepresentative(memberSnap, candidate, el, tr);
}

// 组合外异步验证路径（单一职责）：接收已捕获并规范化的 member / candidate 与必要
// DOM 引用，完成 /validate-ticker 验证、归一化自代理检查、外部已验证标记与统一落地。
// 不改变代理业务行为：成功 / 业务失败（interpretRepVerification 返回 false）/ 异常
// （网络失败）三条路径均恢复提交锁与按钮状态，失败路径不写状态、不调用
// applyUnifiedRep（失败原子性保持），旧关系不被覆盖。
function submitExternalRepresentative(member, candidate, el, tr) {
  if (typeof validateTickerApi !== 'function') {
    showRepPrompt(RZLang.t('optimization.pool.validation.identityUnavailable'), el);
    return;
  }
  mvRepCustomSubmitting = true;
  el.disabled = true;
  const td = tr ? tr.querySelector('.rep-cell') : null;
  const btn = td ? td.querySelector('.rep-action-btn') : null;
  if (btn) { btn.disabled = true; btn.textContent = RZLang.t('portfolio.representative.verifying'); }
  validateTickerApi(candidate).then(function (res) {
    mvRepCustomSubmitting = false;
    el.disabled = false;
    if (btn) refreshRepCell(tr, member); // 恢复按钮状态（含 loading 文案清除）
    if (!interpretRepVerification(res, el)) return;
    // 以服务端归一化 ticker 为准（覆盖 700.HK≈0700.HK 等归一化变体）
    const confirmedNorm = String(res.normalized_ticker || candidate).trim().toUpperCase();
    if (confirmedNorm === member) {
      showRepPrompt(RZLang.t('portfolio.representative.error.self'), el);
      return;
    }
    mvRepExternalVerified[confirmedNorm] = true;
    applyUnifiedRep(member, confirmedNorm, el);
  }).catch(function () {
    mvRepCustomSubmitting = false;
    el.disabled = false;
    if (btn) refreshRepCell(tr, member);
    showRepPrompt(RZLang.t('portfolio.validation.failure.temporaryUnavailable'), el);
  });
}

// provider 身份验证结果解释：成功返回 true；失败显示现有准确错误（identityFailureMessage，不复制）后返回 false。
function interpretRepVerification(res, el) {
  const ok = res && (res.validation_status === 'valid' || res.validation_status === 'identity_mismatch');
  if (ok) return true;
  const msg = (typeof identityFailureMessage === 'function')
    ? identityFailureMessage(res || { validation_status: 'error' })
    : RZLang.t('portfolio.validation.failure.generic');
  showRepPrompt(msg, el);
  return false;
}

// 统一落地：与旧 onRepChange / applyRepExternalLink 同一写入 / 确认弹窗 / 保存路径（单一映射来源）。
// 链 / 循环仍被 validateRepresentativeLinks 拒绝（非法时不写入状态）。成功后清空录入框。
function applyUnifiedRep(member, repNorm, el) {
  const proposed = Object.assign({}, mvRepresentativeLinks);
  proposed[member] = repNorm;
  const res = validateRepresentativeLinks(proposed, getProxyScopeTickers(), mvRepExternalVerified);
  if (!res.ok) {
    showRepPrompt(res.message, el);
    return; // 防御：链/环拒绝，不写入状态、不保存
  }
  const apply = function () {
    mvRepresentativeLinks[member] = repNorm;
    mvRepConfirmedSession = true;
    if (el && el.value) el.value = ''; // 成功后清空录入框（已有关系在 rep-current 展示）
    syncRepOptions();
    scheduleRepSave();
    // ProxyDebug 诊断事件：统一入口处理完成（与旧 onRepChange 同一契约）。
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('proxy:onRepChange:after', { member: member, rep: repNorm });
  };
  if (!mvRepConfirmedSession) {
    mvRepConfirmedSession = true; // 本会话已展示一次性说明，后续选择不再弹窗
    showRepConfirm(member, repNorm, apply, function () {});
  } else {
    apply();
  }
}

// 删除某 member 的代理关系：只删对应 key，进入现有自动保存队列，不影响其它关系，
// 不调用 /validate-ticker，不新建确认框（与既有删除行为一致）。
function onRepDelete(btn) {
  if (!btn) return;
  const tr = btn.closest ? btn.closest('tr') : null;
  const td = tr ? tr.querySelector('.rep-cell') : null;
  if (!td) return;
  const member = (td.dataset.ticker || '').toUpperCase();
  if (!member) return;
  if (mvRepresentativeLinks && mvRepresentativeLinks[member]) {
    delete mvRepresentativeLinks[member];
    syncRepOptions();
    scheduleRepSave();
  }
}

// 登录恢复偏好时由已保存映射重建前端代理草稿并种子化「外部已验证代表」集合（applyPreferencesToUI 调用）。
// 薄包装：不复制 seedRepExternalVerifiedFromSaved 的语义，仅把「重置草稿 + 种子化」两步收口，
// 使 applyPreferencesToUI 主函数保持最短调用、不复制分支。恢复期间不发起 /validate-ticker。
function restoreRepLinksFromPrefs(rawLinks) {
  mvRepresentativeLinks = (rawLinks && typeof rawLinks === 'object') ? Object.assign({}, rawLinks) : {};
  if (typeof seedRepExternalVerifiedFromSaved === 'function') seedRepExternalVerifiedFromSaved(mvRepresentativeLinks);
}

// 组装本次优化请求携带的代表关系（供 callOptimizeApi 调用）：
// 游客强制空映射并清空残留草稿（杜绝跨账号/登录前遗留复用）；登录用户按合并作用域过滤
// mvRepresentativeLinks（放行「组合外已验证代表」），无草稿时回退 prefs.representative_links。
// 与 onRepChange / applyUnifiedRep 共享同一份前端状态与 isRepExternalVerified。
function buildOptimizeRepLinks(prefs) {
  if (typeof currentUser === 'undefined' || !currentUser) {
    if (typeof mvRepresentativeLinks !== 'undefined') mvRepresentativeLinks = {};
    return {};
  }
  if (typeof mvRepresentativeLinks !== 'undefined' && mvRepresentativeLinks
      && typeof mvRepresentativeLinks === 'object') {
    const scope = (typeof getProxyScopeTickers === 'function') ? getProxyScopeTickers() : [];
    const scopeSet = {};
    scope.forEach(function (t) { scopeSet[String(t).toUpperCase()] = 1; });
    const merged = {};
    for (const k of Object.keys(mvRepresentativeLinks)) {
      const v = mvRepresentativeLinks[k];
      const ku = String(k).toUpperCase(), vu = String(v).toUpperCase();
      const vuOk = scopeSet[vu] || (typeof isRepExternalVerified === 'function' && isRepExternalVerified(vu));
      if (scopeSet[ku] && vuOk && ku !== vu) merged[ku] = vu;
    }
    return merged;
  }
  if (prefs && typeof prefs.representative_links === 'object') return prefs.representative_links;
  return {};
}

// 兼容别名：旧组合外手动输入入口统一收敛到 onRepChange（统一入口下二者语义一致）。
// 仅用于既有测试桥与最小调用兼容，生产 UI 不再单独渲染「验证」按钮。
function onRepCustomVerify(inp) { return onRepChange(inp); }
// 兼容别名：旧外部落地函数签名 (member, repNorm, selectEl, inputEl) → 统一落地。
function applyRepExternalLink(member, repNorm, selectEl, inputEl) { return applyUnifiedRep(member, repNorm, inputEl || selectEl); }
