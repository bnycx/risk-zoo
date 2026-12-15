// public/js/draft-view-ui.js — 优化计算底稿（JSON）只读查看入口（结果区内嵌展开，非弹窗）。
//
// 职责（严格限定，不扩展）：
//   1. showDraftViewButton / resetDraftViewButton — 只控制「结果区顶部工具栏」内
//      「查看计算底稿」按钮（#draftViewBtnTop）的显隐；区块标题 #analysisDraftTitle
//      （「计算底稿」）是所在 Card 的固定标题、常驻可见，不参与入口显隐
//      （8 张平级 Card 各有一行可见标题，空态不留无标题空框）。工具栏容器
//      #resultToolbar 的显隐由本文件的 syncResultToolbarVisibility 按入口实际可见状态
//      统一裁定（本文件不重复实现该逻辑）。
//      绝不触碰 AI 提问区域（AI 卡与答案渲染的所有权归 ai-explain-ui.js）。
//   2. toggleDraftView — 工具栏按钮入口：展开 ↔ 收起（沿用旧「预览底稿」的同一折叠语义）。
//      openDraftView — 展开并加载；closeDraftView — 收起并释放内容（保留函数名兼容既有 handler，
//      语义已改为「收起内嵌预览」，不再依赖任何 modal / 遮罩 / body 滚动锁）。
//      预览区 = #draftViewPanel，位于 Optimization 结果区文档流内；本文件不创建弹窗、不锁滚动。
//   2b. draftExportUrl — 由 config.js 的 API_URL（/optimize 端点本身）派生导出端点地址，
//      与全站兄弟端点同一约定（替换尾部 /optimize）；不得直接拼接 base + 完整路径。
//   2c. 状态码语义严格区分：401 未登录 / 403 无权 / 404 missing（状态已变化→收起入口）/
//      422 invalid（底稿暂不可用，不等于没有底稿）/ 5xx 与其他 → 稍后重试。
//   3. 只读预览：textarea 显示 JSON.stringify(JSON.parse(raw), null, 2) 仅用于展示；
//      复制 / 下载始终使用同一份 rawExportText（不美化、不加 BOM、不加说明文字）。
//   4. copyDraftToAi — 一键复制原始 JSON 文本到剪贴板（Clipboard API + textarea 选中兜底）。
//   5. downloadDraftJson — 以 Blob 下载同一份 rawExportText；文件名不含任何个人标识。
//   6. 收起即释放：rawExportText / textarea / Blob URL 全部清空，DOM 不留大型 JSON。
//   7. 账号隔离：请求序号 + identity 守卫，迟到/乱序/账号切换响应一律丢弃；
//      重复点击不并发；loading 总能结束。
//
// 约束：顶层 classic function declarations + 顶层 let；无 IIFE、无 use strict、无 import/export。
// 仅依赖全局 showMsg / currentOptimizeIdentity / firebase / window.PORTFOLIO_CONFIG / ActorPolicy
// （actor-policy.js 的 optimization_draft.export 查询，仅 openDraftView 运行期消费），
// 以及本文件的 setToolbarEntryVisible / syncResultToolbarVisibility（原函数位于已删除的 report-ui.js，现迁入本文件）。
// 不新增 API 字段、不改 Draft Schema、不做任何保存副作用。

// 模块级状态（均为会话内、不持久化）
let _draftViewRawText = null;     // 同一份原始响应文本（复制/下载均用它，不美化）
let _draftViewBlobUrl = null;     // 下载用 Blob URL（关闭时释放）
let _draftViewReqSeq = 0;         // 账号隔离：单调递增请求序号
let _draftViewLoading = false;    // 防重复点击并发 + 保证 loading 必结束
// ── 结果区顶部工具栏入口显隐（仅「查看计算底稿」一个入口）──
// #draftViewBtnTop 自己持有 style.display（'' = 显示 / 'none' = 隐藏）；
// #resultToolbar 只在 draftViewBtnTop 可见时显示。仅此极小 helper，不建立通用 toolbar 框架。
// 只作用于入口与工具栏；「计算底稿」区块标题 #analysisDraftTitle 是固定标题、常驻可见，
// 不参与本 helper 的显隐（8 张平级 Card 各有一行可见标题，空态不留无标题空框）。
function setToolbarEntryVisible(id, visible) {
  const el = document.getElementById(id);
  if (el) el.style.display = visible ? '' : 'none';
}

function syncResultToolbarVisibility() {
  const toolbar = document.getElementById('resultToolbar');
  if (!toolbar) return;
  const el = document.getElementById('draftViewBtnTop');
  const anyVisible = !!el && el.style.display !== 'none';
  toolbar.style.display = anyVisible ? 'flex' : 'none';
}


// ── 结果区内嵌预览（#draftViewPanel）的展开态 ────────────────────────────────
// 显示 = 展开（文档流内向下推开内容）；'none' = 收起（不留空白占位）。非弹窗、不锁滚动。
function isDraftViewOpen() {
  const panel = document.getElementById('draftViewPanel');
  return !!panel && panel.style.display !== 'none';
}

// 工具栏按钮与展开态同步：文字「查看计算底稿」↔「收起计算底稿」+ aria-expanded
// （沿用旧 Report「预览底稿」↔「收起底稿」同一套 disclosure 交互）。
function syncDraftViewToggleUI(open) {
  const btn = document.getElementById('draftViewBtnTop');
  if (!btn) return;
  btn.setAttribute('aria-expanded', String(!!open));
  if (open) {
    btn.setAttribute('data-i18n', 'optimization.draft.viewExpanded');
    btn.textContent = RZLang.t('optimization.draft.viewExpanded');
  } else {
    btn.setAttribute('data-i18n', 'optimization.draft.view');
    btn.textContent = RZLang.t('optimization.draft.view');
  }
}

// 只收口工具栏入口（隐藏 + 复位折叠文案）；不隐藏预览区、不清内容、不触碰旧 Report、
// 不触碰「计算底稿」固定标题、不触碰 AI 提问区域。
// 用于 404 / 422：入口收起（页面状态已变化），但预览区保留明确错误提示，不出现空白展开区。
function hideDraftViewEntry() {
  setToolbarEntryVisible('draftViewBtnTop', false);
  syncResultToolbarVisibility();
  syncDraftViewToggleUI(false);
}

// 顶部工具栏「查看计算底稿」按钮：登录且本次/上次结果已持久化（optimization_saved）才显示。
// 调用方（optimization-results-ui.js applyApiResult）已做 currentUser + optimization_saved 判定。
// 独立显隐：本函数只显示 #draftViewBtnTop，不改变旧 Report 两个入口、
// 不影响「计算底稿」固定标题、不影响 AI 提问区域显隐；
// #resultToolbar 是否显示统一由本文件的 syncResultToolbarVisibility 按
// 「入口的实际可见状态」裁定（不在此重复实现工具栏可见性逻辑）。
function showDraftViewButton() {
  setToolbarEntryVisible('draftViewBtnTop', true);
  syncResultToolbarVisibility();
  syncDraftViewToggleUI(isDraftViewOpen());
}

// 收回入口 + 收起预览 + 释放内容。调用方：
//   - calculation-controller.js doCalculate 开头（新一轮计算 → 收起并清空旧内容，待新 Draft 保存成功后重新显示）；
//   - resetDraftViewState（登出 / 账号切换）。
// 只收口本入口自身（入口按钮 + 同域「计算底稿」标题 + 预览内容）：
// 不隐藏结果分析区域与其中的「AI 提问」标题，也不触碰 AI 提问区域。
function resetDraftViewButton() {
  hideDraftViewEntry();
  closeDraftView();
}

// 账号切换 / 登出边界统一收口（隐藏入口 + 收起预览 + 清空文本与 Blob）。
function resetDraftViewState() {
  resetDraftViewButton();
}

function showDraftViewError(msg) {
  const el = document.getElementById('draftViewError');
  if (el) { el.textContent = msg; el.style.display = 'block'; }
}

// 工具栏按钮入口：展开 ↔ 收起。已展开时再次点击只收起（不重复请求）。
// 返回 openDraftView() 的 Promise（点击处理器忽略返回值；但必须返回，否则调用方无法
// 观察到「展开完成」，且 _draftViewLoading 的时序在测试/编排中不可控）。
function toggleDraftView() {
  if (isDraftViewOpen()) { closeDraftView(); return; }
  return openDraftView();
}

// 导出端点地址：与全站「兄弟端点」同一派生约定 —— config.js 的 API_URL 是 /optimize
// 端点本身（生产值 "/api/optimize"，不是 base URL），其余端点一律用「替换尾部 /optimize」
// 派生（参照 portfolio-nav.js 的 /fx、/nav，portfolio.js 的 /preferences，
// optimization-pool-input-ui.js 的 /validate-ticker，calculation-controller.js 的 /portfolio-value）。
// 直接拼接 base + '/api/optimization-draft-export' 会得到 /api/optimize/api/optimization-draft-export
// 这类重复路径，Worker 未匹配任何路由 → 404（表现为「暂无可用的计算底稿」假象）。
function draftExportUrl() {
  const base = (window.PORTFOLIO_CONFIG && window.PORTFOLIO_CONFIG.API_URL) || '';
  return base.replace(/\/optimize$/, '/optimization-draft-export');
}

// 状态码 → 消息 key（延迟求值：显示时再调用 RZLang.t()，不缓存加载时语言）。
// hideEntry=true 表示该状态下「按钮所依据的页面状态已变化」，应同时收起入口（提示保留在区内）。
const DRAFT_VIEW_STATUS_KEY = {
  401: { key: 'optimization.draft.errLoginRequired', hideEntry: false }, // 未认证（登录态失效）→ 可重登后重试
  403: { key: 'optimization.draft.errForbidden', hideEntry: false },    // 无权访问 → 非状态变化，保留入口
  404: { key: 'optimization.draft.errNotFound', hideEntry: true },      // missing：状态已变化
  422: { key: 'optimization.draft.errInvalid', hideEntry: true },       // invalid：底稿损坏/无效（不等于「没有底稿」）
};

// 失败收口：显示提示（可选收起入口）+ 清空文本与原始副本（复制 / 下载随之为空，
// 不残留上一账号或上一次的内容）+ 复位 loading。ta 由调用方缓存传入，不重复取 DOM。
// hideEntry 只收口工具栏入口，预览区保持打开以显示准确提示（不出现空白展开区）。
function failDraftViewLoad(msg, hideEntry, ta) {
  showDraftViewError(msg);
  if (hideEntry) hideDraftViewEntry();
  ta.value = '';
  _draftViewRawText = null;
  _draftViewLoading = false;
}

// 非成功响应 → 失败语义裁定并收口；返回 true 表示已处理（调用方直接 return）。
// 204 与 404 同义（无内容）；401/403/404/422 由 DRAFT_VIEW_STATUS_KEY 映射；
// 5xx / 503 / 其它非预期状态一律「稍后重试」，不暴露状态码，不与 missing 混淆。
function failDraftViewHttpStatus(resp, ta) {
  if (resp.status === 204) {
    failDraftViewLoad(RZLang.t(DRAFT_VIEW_STATUS_KEY[404].key), DRAFT_VIEW_STATUS_KEY[404].hideEntry, ta);
    return true;
  }
  const mapped = DRAFT_VIEW_STATUS_KEY[resp.status];
  if (mapped) { failDraftViewLoad(RZLang.t(mapped.key), mapped.hideEntry, ta); return true; }
  if (!resp.ok) { failDraftViewLoad(RZLang.t('optimization.draft.errGeneric'), false, ta); return true; }
  return false;
}

// 按需加载并展开内嵌预览：仅用户展开时发起 GET（收起后再次展开会重新请求，不复用已释放内容）。
// 账号隔离序号 + identity 守卫；重复点击被 _draftViewLoading 拦截。
async function openDraftView() {
  if (_draftViewLoading) return; // 防重复点击并发
  const panel = document.getElementById('draftViewPanel');
  const ta = document.getElementById('draftViewText');
  const errEl = document.getElementById('draftViewError');
  if (!panel || !ta) return;

  const mySeq = ++_draftViewReqSeq;
  const myIdentity = currentOptimizeIdentity();
  _draftViewLoading = true;
  if (errEl) errEl.style.display = 'none';
  ta.value = RZLang.t('optimization.draft.loading');
  // 内嵌展开：文档流内显示（无遮罩、无 fixed/absolute、不锁 body 滚动）。
  panel.style.display = 'block';
  syncDraftViewToggleUI(true);

  const user = (window.firebase && firebase.auth) ? firebase.auth().currentUser : null;
  // 防御性 capability 复核（与 AI Explain 提交前复核同构）：无 optimization_draft.export
  // capability（游客 / 登出）不发起导出请求；token 获取仍用 Firebase 当前会话，
  // endpoint / method / 错误映射 / 响应处理均不变。
  if (!ActorPolicy.can('optimization_draft.export') || !user) {
    failDraftViewLoad(RZLang.t('optimization.draft.errLoginRequired'), false, ta);
    return;
  }
  let token;
  try { token = await user.getIdToken(); }
  catch (e) {
    failDraftViewLoad(RZLang.t('optimization.draft.errTokenExpired'), false, ta);
    return;
  }
  let resp;
  try {
    resp = await fetch(draftExportUrl(), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token },
      cache: 'no-cache',
    });
  } catch (e) {
    failDraftViewLoad(RZLang.t('optimization.draft.errNetwork'), false, ta);
    return;
  }
  // 账号切换 / 登出：迟到响应丢弃（不回填、不重绘）
  if (mySeq !== _draftViewReqSeq || myIdentity !== currentOptimizeIdentity()) {
    _draftViewRawText = null;
    _draftViewLoading = false;
    return;
  }
  if (failDraftViewHttpStatus(resp, ta)) return;
  const text = await resp.text();
  if (mySeq !== _draftViewReqSeq || myIdentity !== currentOptimizeIdentity()) {
    _draftViewRawText = null;
    _draftViewLoading = false;
    return;
  }
  _draftViewRawText = text;
  // 只读预览：仅展示用格式化；复制/下载仍用原始文本，绝不改写任何字段。
  try { ta.value = JSON.stringify(JSON.parse(text), null, 2); }
  catch (e) { ta.value = text; } // 解析失败原样显示（仍支持复制/下载）
  _draftViewLoading = false;
}

// 一键复制：始终使用 _draftViewRawText（同一份原始响应，不美化/不加 BOM/不加说明）。
function copyDraftToAi() {
  if (!_draftViewRawText) { showMsg(RZLang.t('optimization.draft.loadFirst'), 'warn'); return; }
  const text = _draftViewRawText;
  const fallback = function () {
    const ta = document.getElementById('draftViewText');
    if (!ta) return;
    ta.focus(); ta.select();
    try { document.execCommand('copy'); showMsg(RZLang.t('optimization.draft.copied'), 'ok'); }
    catch (e) { showMsg(RZLang.t('optimization.draft.copyFailed'), 'error'); }
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function () {
      showMsg(RZLang.t('optimization.draft.copied'), 'ok');
    }, function () { fallback(); });
  } else {
    fallback();
  }
}

// 下载同一份 rawExportText（JSON）。文件名不含 uid/email/用户名/资产/组合名/本地路径/非 ASCII 用户数据。
function downloadDraftJson() {
  if (!_draftViewRawText) { showMsg(RZLang.t('optimization.draft.loadFirst'), 'warn'); return; }
  try {
    const blob = new Blob([_draftViewRawText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    _draftViewBlobUrl = url;
    const a = document.createElement('a');
    a.href = url;
    a.download = draftExportFileName();
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch (e) {
    showMsg(RZLang.t('optimization.draft.downloadFailedPrefix') + e.message, 'error');
  }
}

// 文件名日期优先级：draft.id.created_at → 顶层 result_saved_at → 浏览器 UTC（YYYY-MM-DD）。
function draftExportFileName() {
  let d = null;
  if (_draftViewRawText) {
    try {
      const obj = JSON.parse(_draftViewRawText);
      const idCreated = obj && obj.draft && obj.draft.id && obj.draft.id.created_at;
      const savedAt = obj && obj.result_saved_at;
      const src = idCreated || savedAt;
      if (src) d = String(src).slice(0, 10);
    } catch (e) {}
  }
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    d = new Date().toISOString().slice(0, 10);
  }
  return 'risk-zoo-optimization-draft-' + d + '.json';
}

// 收起内嵌预览并释放全部内容（供工具栏按钮 / 区域内「收起」/ 登出 / 账号切换 / 新一轮计算共用）。
// 语义：收起（不是关闭弹窗）。bump 请求序号使在途响应失效 → 迟到响应不会把大型 JSON 回填进
// 已收起的 DOM；rawExportText / textarea / Blob URL 一并清空。
function closeDraftView() {
  _draftViewReqSeq++;                 // 失效在途请求（迟到响应丢弃）
  const panel = document.getElementById('draftViewPanel');
  const ta = document.getElementById('draftViewText');
  if (panel) panel.style.display = 'none';
  if (ta) ta.value = '';
  _draftViewRawText = null;
  if (_draftViewBlobUrl) { URL.revokeObjectURL(_draftViewBlobUrl); _draftViewBlobUrl = null; }
  _draftViewLoading = false;
  syncDraftViewToggleUI(false);
}

// 顶部按钮点击绑定（DOM 已就绪：本脚本位于 body 末尾）→ 展开 / 收起切换。
(function bindDraftViewButton() {
  const btn = document.getElementById('draftViewBtnTop');
  if (btn) btn.onclick = toggleDraftView;
})();
