let _calcInFlight = false;
let _valueInFlight = false;   // 阶段 C：仅计算组合市值（/portfolio-value）进行中

// 优化响应隔离：单调递增请求序号 + 请求发起时的账号 identity。
// 二者配合作为「响应归属」主机制——迟到/乱序响应仅当序号仍是当前有效序号且
// 账号 identity 与发起时一致才允许应用，否则丢弃（不重绘、不清除新请求 loading）。
let _optimizeReqSeq = 0;
let _optimizeReqIdentity = null;

// 组合市值响应隔离：与优化链同构——单调递增请求序号 + 请求发起时的账号 identity。
// 二者作为「响应归属」主机制（见 doCalculateValue / invalidateStaleValueRequest）。
let _valueReqSeq = 0;
let _valueReqIdentity = null;

// 账号 identity 稳定标识：登录优先用 Firebase 当前会话 uid（真实且稳定），
// 旧式 currentUser 仅含 email 时回退 email；游客明确为 'anonymous'。
// 严禁仅比较 currentUser 对象引用——登录/登出会重建对象，引用比较会误判同账号为不同账号。
function currentOptimizeIdentity() {
  const fb = (typeof firebase !== 'undefined') ? firebase.auth().currentUser : null;
  if (fb && fb.uid) return 'uid:' + fb.uid;
  if (currentUser && currentUser.email) return 'email:' + currentUser.email;
  return 'anonymous';
}

// 账号切换 / 登出边界：若当前在途优化属于旧账号，主动结束其 loading 态
// （按钮 disabled / 计算中 UI / _calcInFlight），避免旧账号迟到响应永久停留在「计算中…」。
// 不依赖旧响应最终返回才解除账号切换后的 loading；同账号最新请求不受影响（其 identity 仍匹配）。
function invalidateStaleOptimizeRequest() {
  if (!_calcInFlight) return;
  if (_optimizeReqIdentity !== null && _optimizeReqIdentity !== currentOptimizeIdentity()) {
    finishPortfolioCalculation();
  }
}

// 组合市值响应隔离：与优化链同构。账号切换 / 登出 / 登录态变为游客或 null 时，
// 若当前在途组合市值属于旧账号，主动结束其 loading（按钮/计算中 UI / _valueInFlight），
// 避免旧账号迟到响应永久停留在「计算中…」。不依赖旧响应最终返回才解除。
// 同账号最新请求不受影响（其 identity 仍匹配）；不改变业务 Snapshot / 不发送网络请求。
function invalidateStaleValueRequest() {
  if (!_valueInFlight) return;
  if (_valueReqIdentity !== null && _valueReqIdentity !== currentOptimizeIdentity()) {
    ++_valueReqSeq;            // 使所有既有在途请求失效
    _valueReqIdentity = null;  // 清除当前请求 owner identity
    finishCalcValue();         // 终止旧请求拥有的 loading，不影响新请求（新请求会自行结束）
  }
}

// 游客失败原因写入结果区（不打开诊断折叠区）；非游客或 helper 未加载时静默跳过。
function showGuestFailureNoticeForGuest(status, reason) {
  if (currentUser || typeof showGuestFailureNotice !== 'function') return;
  showGuestFailureNotice(status, reason);
}

function calculatePortfolio(skipAuth, skipOptimize, staticResult, staticAnalysis) {
  // 阶段 C：纯估值进行中时阻止并发优化（防状态串线）
  if (_valueInFlight) {
    showMsg(RZLang.t('portfolio.valuation.toast.inflightWarn'), 'warn');
    return;
  }
  // 优化进行中阻止重复发起：防程序化调用绕过按钮 disabled 造成并发请求。
  // 序号 + identity 守卫仍是响应归属主机制（账号切换迟到响应非入口防重入可解）。
  if (_calcInFlight) {
    showMsg(RZLang.t('optimization.inflightWarn'), 'warn');
    return;
  }
  // 游客（未登录）滚动 60 分钟内可免费计算 3 次：不强制登录拦截，由 Worker 的 Durable Object
  // （GUEST_QUOTA，按匿名主体 CF-Connecting-IP 哈希定位实例，calculated_at 时间戳数组）做服务端
  // 权威限制；额度用尽返回 guest_calculation_limit_reached + retry_after_seconds。
  // localStorage 仅作显示与倒计时用途，绝不作为安全或权威限制。
  // skipAuth=true：落地页示例预览用，不强制登录、必渲染客户端图表。
  const fbEnabled = window.PORTFOLIO_CONFIG && window.PORTFOLIO_CONFIG.FIREBASE.apiKey.indexOf("YOUR_") !== 0;
  if (fbEnabled && (!currentUser) && !skipAuth && guestRemaining() === null) {
    // 额度提示改为页面级居中 modal（原先是右上角 toast，不居中）；额度逻辑本身未变。
    // 仅首次访问（本地尚无服务端额度值）提示一次；后续点击不再重复打断。
    showGuestQuotaModal(guestWaitHint());
    // 不 return —— 只要还有额度就允许游客继续调用 /api/optimize（服务端 DO 为最终权威）。
  }

  // 唯一的前端拦截：游客额度已归零且倒计时未结束（静态示例预览 staticResult 不受影响）
  if (!currentUser && !staticResult && guestBlocked()) {
    showGuestQuotaModal(guestWaitHint());
    updateGuestCalcButton();
    return;
  }

  // 先验证输入
  const data = getInputData();
  if (data.length === 0) {
    showMsg(RZLang.t('optimization.inputEmpty'), 'warn');
    expandPortfolioInfoForError();
    return;
  }
  // 数量边界：单行(<2)与超限(>30)在发送前直接阻止，给出明确提示——
  // 否则会被 Worker/Oracle 以 generic 400 拒收，逐行身份核对不执行，表现为「该行无反应」。
  if (data.length < MIN_ASSET_ROWS) {
    showMsg(RZLang.t('optimization.assetLimit.minimumPrefix') + MIN_ASSET_ROWS + RZLang.t('optimization.assetLimit.minimumMiddle') + data.length + RZLang.t('optimization.assetLimit.currentSuffix'), 'warn');
    expandPortfolioInfoForError();
    return;
  }
  if (data.length > MAX_ASSET_ROWS) {
    showMsg(RZLang.t('optimization.assetLimit.maximumPrefix') + MAX_ASSET_ROWS + RZLang.t('optimization.assetLimit.maximumMiddle') + data.length + RZLang.t('optimization.assetLimit.blockedSuffix'), 'warn');
    expandPortfolioInfoForError();
    return;
  }

  // 显示加载状态，让浏览器先渲染
  _calcInFlight = true;
  const btn = document.querySelector('.btn-calc');
  btn.disabled = true;
  btn.innerHTML = RZLang.t('optimization.calculating');
  btn.style.opacity = '0.7';
  // 阶段 C：优化进行中同时禁用纯估值入口（防重复提交 / 状态串线）
  const valBtn = document.querySelector('.btn-calc-value');
  if (valBtn) { valBtn.disabled = true; valBtn.style.opacity = '0.7'; }

  setTimeout(() => doCalculate(skipOptimize, staticResult, staticAnalysis), 50);
}

// 本地预览：按股数构造客户端图表数据并做首次渲染（无正式计算快照时才写入估值展示区）。
// 已有可绘制正式快照时只重绘快照，不用股数预览覆盖（见 hasCalcSnapshot 守卫）。
// 返回后续分支需要显式传递的 { totalShares, localSorted }。
function renderLocalPortfolioPreview(data) {
  const totalShares = data.reduce((s, d) => s + d.shares, 0);
  // 守卫：无正股（空 / 全 0 股）时不得构造本地权重预览——shares / 0 会产生 NaN 权重，
  // 用 `|| 1` 掩盖只会把错误语义伪装成合法权重。此处直接返回空预览，不写任何展示区。
  if (!(totalShares > 0)) {
    return { totalShares: 0, localSorted: [] };
  }
  const localSorted = data.map(d => ({
    ticker: d.ticker,
    shares: d.shares,
    value: d.shares,
    weight: d.shares / totalShares,
    unitLabel: '股',
  }));
  localSorted.sort((a, b) => b.weight - a.weight);

  const maxWt = (localSorted[0].weight * 100).toFixed(1) + '%';

  // 正式计算快照守卫：Treemap / 详细持仓 / 持仓数量 / 最大权重同源于正式
  // CurrentValuationSnapshot（「计算组合」产物）。已有可绘制正式快照时，点击
  // 「开始优化」不得用 shares 本地预览覆盖这些正式展示——Treemap 继续由
  // renderTreemapFromState() 从 currentTreemapState 派生，明细与汇总保持快照原值；
  // 无快照（首屏静态示例 / 从未计算）沿用既有本地预览 fallback。
  // 只决定「本地 shares 预览能否覆盖正式展示」，不影响 optimization 请求与结果 UI。
  const hasCalcSnapshot = !!(typeof currentTreemapState !== 'undefined' && currentTreemapState
    && currentTreemapState.hasDrawableValue === true);

  // 总市值卡片：请求中态（绝不写股数合计）。#sumCount 改为「资产数量：N项」。
  setTotalValueCard('loading');
  if (!hasCalcSnapshot) {
    document.getElementById('sumCount').textContent = String(data.length);
  }
  // 新一轮计算：清除上一轮逐行高亮与身份汇总
  clearAllRowValidation();
  const idBox = document.getElementById('identitySummary');
  if (idBox) idBox.hidden = true;
  const banner = document.getElementById('identityErrorBanner');
  if (banner) banner.hidden = true;

  // 本地预览图表（按股数，独立展示，不影响总市值卡片）：
  // 有正式快照时只重绘快照（不改数据源）；无快照时才用本地预览。
  if (hasCalcSnapshot) {
    if (typeof renderTreemapFromState === 'function') renderTreemapFromState();
  } else {
    renderTreemap(localSorted);
    renderDetailTable(localSorted, totalShares);
  }
  return { totalShares, localSorted };
}

// 示例预览模式（未登录且未提供静态结果）：只渲染客户端图表（treemap / 明细 / 摘要），
// 不调后端优化器，避免给访客展示报错。
function renderSkipOptimizePreview() {
  const frontierEl = document.getElementById('frontierChart');
  frontierEl.innerHTML = `<div style="text-align:center;padding:50px 20px;line-height:1.8">
      <p style="color:#ece9e2;font-size:14px;font-weight:600">${RZLang.t('optimization.preview.title')}</p>
      <p style="color:#a3a099;font-size:12px;margin-top:8px">${RZLang.t('optimization.preview.body')}</p>
    </div>`;
  document.getElementById('mvOptBrief').innerHTML = '';
  document.getElementById('mvDynamicSettings').innerHTML = '';
  document.getElementById('mvOptCards').innerHTML = '';
  document.getElementById('optGridCompare').innerHTML = '';
  document.getElementById('optTableWrap').innerHTML = '';
}

// 优化 API 失败的统一处理：展示上一次成功对比 + 防御纵深 error-box（textContent 注入）。
function handlePortfolioCalculationFailure(err, frontierEl) {
  // 网络/HTTP 错误：无可用本次结果，展示上一次成功对比（若有）
  renderSettingsComparison({ status: 'failed', reason: 'request_error' });
  // 防御纵深：动态错误文案用 createElement + textContent，绝不经 innerHTML 注入
  const wrap = document.createElement('div');
  wrap.style.textAlign = 'center';
  wrap.style.padding = '50px 20px';
  wrap.style.lineHeight = '1.8';
  const title = document.createElement('p');
  title.style.color = '#c4756a';
  title.style.fontSize = '15px';
  title.style.fontWeight = '600';
  title.textContent = RZLang.t('optimization.unavailable');
  const msg = document.createElement('p');
  msg.style.color = '#a3a099';
  msg.style.fontSize = '13px';
  msg.style.marginTop = '8px';
  msg.textContent = err.message || '';
  wrap.appendChild(title);
  wrap.appendChild(msg);
  frontierEl.textContent = '';
  frontierEl.appendChild(wrap);
}

// 优化计算结束的统一收尾：解除 busy、恢复两个计算入口按钮，并重套游客额度按钮状态。
function finishPortfolioCalculation() {
  _calcInFlight = false;
  _optimizeReqIdentity = null;   // 请求已结束：清除模块级归属，避免被视为仍 active
  const btn = document.querySelector('.btn-calc');
  btn.disabled = false;
  btn.innerHTML = RZLang.t('optimization.start');
  btn.style.opacity = '1';
  // 阶段 C：恢复纯估值入口
  const valBtn = document.querySelector('.btn-calc-value');
  if (valBtn) { valBtn.disabled = false; valBtn.textContent = RZLang.t('portfolio.valuation.calculate'); valBtn.style.opacity = '1'; }
  // 若游客本轮已把额度用完（remaining=0 或 429），在此重新套用禁用 + 倒计时
  updateGuestCalcButton();
}

// 静态示例分析结果的唯一应用点：只在 staticResult 分支调用，复用真实成功路径的
// 同一批入口；不新增示例状态机，也不让示例自动发任何请求。
function applyStaticAnalysisResults(staticAnalysis) {
  if (!staticAnalysis) return;
  if (staticAnalysis.valuation && typeof applyValuationResult === 'function') {
    applyValuationResult(staticAnalysis.valuation);
  }
  if (staticAnalysis.risk && typeof RZRiskAnalysis !== 'undefined'
      && RZRiskAnalysis && typeof RZRiskAnalysis.applyResult === 'function') {
    RZRiskAnalysis.applyResult(staticAnalysis.risk);
  }
}

// 持仓已被用户改动后发起真实计算：示例估值 / 风险不再代表当前组合，
// 先清掉展示，由正式结果接管。沿用既有 client-dirty 信号，不新增示例状态。
function clearStaleExampleResults() {
  if (typeof isHoldingsClientDirty !== 'function' || !isHoldingsClientDirty()) return;
  if (typeof setCurrentValuationCard === 'function') setCurrentValuationCard('none');
  if (typeof invalidateRiskAnalysisResult === 'function') invalidateRiskAnalysisResult();
}

function doCalculate(skipOptimize, staticResult, staticAnalysis) {
  if (typeof resetDraftViewButton === 'function') resetDraftViewButton();      // 新一轮计算开始：隐藏旧「查看计算底稿」入口，防下载上一次结果
  clearPersistenceWarning();   // 每次新计算前清除上一次持久化失败横幅
  const data = getInputData();
  if (data.length === 0) {
    showMsg(RZLang.t('optimization.inputEmpty'), 'warn');
    // 空输入退出必须收尾：进入 doCalculate 前 calculatePortfolio 已置 _calcInFlight=true，
    // 而本分支不会发起任何请求（无 Promise → then/catch 不可能收尾）。若在此直接 return，
    // 「开始优化」与「计算组合市值」两个入口将被永久锁定（入口防重入 + 互锁）。
    // 典型触发：置位后 50ms 定时窗口内账号切换清空输入表（auth 边界此时因 request identity
    // 尚未建立而无法清理）。此处仅复位本轮在途态，不改变提示文案与请求 / 账号隔离语义。
    finishPortfolioCalculation();
    return;
  }

  // 新一轮计算开始：清除上一轮的 AI 解释（不影响原优化结果），并使上一轮在途 AI 请求失效
  // （迟到响应一律丢弃，不显示给新一轮结果区；与优化 / 组合市值响应隔离同构）。force=true
  // 表示新一轮优化主动让上一轮在途 AI 请求失效，不依赖账号是否变化。
  if (typeof invalidateStaleAiExplainRequest === 'function') invalidateStaleAiExplainRequest(true);
  clearAiExplanation();

  const { totalShares, localSorted } = renderLocalPortfolioPreview(data);

  const tickers = data.map(d => d.ticker), frontierEl = document.getElementById('frontierChart');

  // 静态示例结果（落地页预渲染）：直接渲染前端嵌入的预计算 JSON，无需后端
  if (staticResult) {
    applyApiResult(staticResult, localSorted, null, 'old');
    globalThis.applyStaticAnalysisResults?.(staticAnalysis);
    finishPortfolioCalculation();
    return;
  }
  globalThis.clearStaleExampleResults?.();

  // 示例预览模式（未登录且未提供静态结果）：只渲染客户端图表（treemap / 明细 / 摘要），
  // 不调后端优化器，避免给访客展示报错
  if (skipOptimize) { renderSkipOptimizePreview(); finishPortfolioCalculation(); return; }

  // 正式计算：调后端 server.py（shares → 真实 HKD 市值 → 权重）
  frontierEl.innerHTML = '<p style="text-align:center;color:#a3a099;padding:80px 0">' + RZLang.t('portfolio.calculation.pullingHistory') + '</p>';
  ['mvOptBrief', 'mvDynamicSettings', 'mvOptCards', 'optGridCompare', 'optTableWrap']
    .forEach(id => { document.getElementById(id).innerHTML = ''; });

  // 请求归属捕获：单调递增序号 + 当前账号 identity（稳定标识）。
  const myReqSeq = ++_optimizeReqSeq;
  const myReqIdentity = currentOptimizeIdentity();
  // 写入模块级 identity：供 auth 切换/登出边界的 invalidateStaleOptimizeRequest
  // 判断「在途请求是否属于旧账号」（仅在真实请求开始时赋值，不比较对象引用）。
  _optimizeReqIdentity = myReqIdentity;
  callOptimizeApi(tickers).then(apiResult => {
    // 响应归属校验：序号已非当前有效序号（旧请求迟到）或账号已切换 → 丢弃该响应，
    // 不应用结果 / 不重绘 / 不结束 loading（loading 由当前有效请求或 auth 清理边界负责）。
    if (myReqSeq !== _optimizeReqSeq || myReqIdentity !== currentOptimizeIdentity()) {
      return;
    }
    // P5-3：结果保存时间统一走 mvResultSavedAt（优先规范字段 result_saved_at，
    // 旧别名 last_successful_optimization_at 仅作兼容）；POST 响应不再含裸 result_saved_at 字面读取。
    applyApiResult(apiResult, localSorted, mvResultSavedAt(apiResult), 'fresh');
    // 本次未成功（failed / partial_success / 求解器失败 / 数据不足 / 预检不可行）：
    // 展示「上一次成功优化结果」对比（持仓与总市值已保存；本结果不覆盖旧成功结果）。
    const st = apiResult.optimization_status || '';
    if (st !== 'success' && st !== 'constraint_boundary') {
      renderSettingsComparison({ status: st, reason: apiResult.optimization_reason });
      showGuestFailureNoticeForGuest(st, apiResult.optimization_reason);
    }
    // 游客成功计算：以服务端 guest_quota 为准更新剩余次数。
    // 服务端未返回该字段（旧版 Worker）时不改动本地状态 —— 绝不在第 1 次成功后就锁死按钮一小时。
    if (!currentUser && applyGuestQuota(apiResult.guest_quota)) {
      const left = guestRemaining();
      // 位置调整：原先走 showMsg → 右上角 toast（top:20px/right:20px，3 秒自动消失），
      // 现改用已有的页面级居中弹窗 #guestQuotaModal。文案、出现时机、关闭按钮与关闭逻辑一律沿用；
      // 额度计算、倒计时、429 与登录流程一字未改。此处不再调用 showMsg —— 关闭居中提示后
      // 绝不会在右上角重复出现同一条提示。其它普通 showMsg 提示继续留在右上角。
      showGuestQuotaModal(left > 0 ? RZLang.t('optimization.quota.completePrefix') + left + RZLang.t('optimization.quota.remainingSuffix') : RZLang.t('optimization.quota.exhaustedMessage'));
    }
    // 优化成功不展示「持仓和 NAV 未保存」横幅：INCIDENT-5B 后 /optimize 不再持久化
    // holdings/NAV（仅保存优化结果），故 holdings_saved=false 属预期而非失败；独立的
    // doCalculateValue（计算组合市值）路径保留其自身的保存失败横幅。
    // 阶段 J1：组合信息摘要的保存结果标记（仅登录用户；估值未成功不算保存失败，不覆盖旧标记）。
    if (currentUser && typeof setPortfolioInfoSaveState === 'function') {
      if (apiResult.holdings_saved) setPortfolioInfoSaveState('saved');
      else if (apiResult.optimization_reason !== 'valuation_failed') setPortfolioInfoSaveState('failed');
    }
    // K1B：优化成功且持仓落库 → 标记已落库持仓并自动重试一次暂缓的 Proxy 快照。
    if (apiResult.optimization_saved && typeof mvMarkHoldingsPersisted === 'function') mvMarkHoldingsPersisted();
    // C6A 消费者统一：optimization 链不写卡片状态源（契约 8），结束loading 时
    // 按状态源重绘卡片（恢复本次 loading 前的当前估值显示）。
    if (typeof repaintTotalValueCard === 'function') repaintTotalValueCard();
    finishPortfolioCalculation();
  }).catch(err => {
    if (myReqSeq !== _optimizeReqSeq || myReqIdentity !== currentOptimizeIdentity()) {
      return;
    }
    handlePortfolioCalculationFailure(err, frontierEl);
    if (typeof repaintTotalValueCard === 'function') repaintTotalValueCard();
    finishPortfolioCalculation();
  });
}

// ═════════════════════════════════════
// 阶段 C：仅计算组合市值（POST /portfolio-value，纯估值，不运行优化）
// 与「开始优化」（POST /optimize）完全独立的入口：独立 loading/成功/错误状态；
// 成功后只更新估值相关状态（逐项市值 / Total NAV / Treemap / 详细持仓），
// 绝不构造优化权重 / 有效前沿 / 报告，也绝不覆盖最近一次成功优化结果。
// 登录用户由 Oracle 完成 holdings + NAV 持久化，前端不重复写入；游客只展示本次估值。
// ═════════════════════════════════════
function calculatePortfolioValue() {
  if (_valueInFlight) return;                // 防重复提交
  if (_calcInFlight) { showMsg(RZLang.t('optimization.inflightWarn'), 'warn'); return; }
  // 组合市值独立额度：本地倒计时未结束（服务端权威 429）时前端先行阻断，展示恢复时间
  if (valueBlocked()) {
    showMsg(valueWaitHint(), 'warn');
    updateValueQuotaButton();
    return;
  }
  const data = getInputData();
  // 完整持仓访问器：缺失（既有无该符号的离线沙箱 / 旧加载顺序）时回退为估值子集，
  // 行为与引入虚拟持仓前逐字一致，不静默放宽也不新增状态。
  const allHoldings = (typeof getHoldingsForPersist === 'function') ? getHoldingsForPersist() : data;
  // 三种输入形状（唯一判据 = 两个访问器，不引入新状态）：
  //   A) 完整持仓为空 → 保持既有空输入错误（无任何行可保存）；
  //   B) 完整持仓非空但估值子集为空（全部为 0 股观察证券）→ 允许发请求：只保存观察列表，
  //      不做任何估值 / 组合权重计算（后端返回 empty DTO，见 /portfolio-value 合同）；
  //   C) 混合正股 + 0 股 → 仅正股进入估值子集，完整列表随 holdings_all 落库。
  if (allHoldings.length === 0) {
    showMsg(RZLang.t('optimization.inputEmpty'), 'warn');
    expandPortfolioInfoForError();
    return;
  }
  // 空份额行（有 ticker、未勾选虚拟持仓）既不是实际持仓也不是虚拟持仓：
  // 不得静默丢弃、也不得自动转成 0，给出明确提示并要求用户补齐或勾选虚拟持仓。
  if (typeof hasMissingSharesRow === 'function' && hasMissingSharesRow()) {
    showMsg(RZLang.t('portfolio.input.virtualMissingShares'), 'warn');
    expandPortfolioInfoForError();
    return;
  }
  // 数量边界只约束「估值子集」：0 股观察证券不估值，不占估值名额（后端 2–50 同口径）。
  if (data.length > 0 && data.length < MIN_ASSET_ROWS) {
    showMsg(RZLang.t('portfolio.valuation.countLimit.minimumPrefix') + MIN_ASSET_ROWS + RZLang.t('portfolio.valuation.countLimit.minimumMiddle') + data.length + RZLang.t('portfolio.valuation.countLimit.currentSuffix'), 'warn');
    expandPortfolioInfoForError();
    return;
  }
  if (data.length > MAX_ASSET_ROWS) {
    showMsg(RZLang.t('portfolio.valuation.countLimit.maximumPrefix') + MAX_ASSET_ROWS + RZLang.t('portfolio.valuation.countLimit.maximumMiddle') + data.length + RZLang.t('portfolio.valuation.countLimit.blockedSuffix'), 'warn');
    expandPortfolioInfoForError();
    return;
  }
  _valueInFlight = true;
  const valBtn = document.querySelector('.btn-calc-value');
  if (valBtn) { valBtn.disabled = true; valBtn.textContent = RZLang.t('portfolio.valuation.calculating'); valBtn.style.opacity = '0.7'; }
  const optBtn = document.querySelector('.btn-calc');
  if (optBtn) { optBtn.disabled = true; optBtn.style.opacity = '0.7'; }
  setTimeout(doCalculateValue, 50);
}

function doCalculateValue() {
  const data = getInputData();
  // 完整持仓访问器在离线沙箱 / 旧加载顺序下可能缺席：以全局属性查找 + 数组筛选选出
  // 可用读取函数，缺席时回退估值子集（与引入虚拟持仓前逐字一致）。本函数复杂度为
  // 既有登记债务，此处不引入新的分支判定。
  const allHoldings = [function () { return data; }, globalThis.getHoldingsForPersist]
    .filter(function (f) { return typeof f === 'function'; }).pop()();
  if (allHoldings.length === 0) {
    showMsg(RZLang.t('optimization.inputEmpty'), 'warn');
    finishCalcValue();
    return;
  }
  // 估值子集为空 ⇔ 全部为 0 股观察证券：本次只保存持仓事实，不做任何估值 / 权重计算
  // （不在前端构造任何组合预览，避免 0 股被平均分配成虚构权重或产生 NaN）。
  const observationsOnly = (data.length === 0);
  const tickers = data.map(d => d.ticker);
  const shares = data.map(d => d.shares);
  // 组合市值响应隔离：请求发起时冻结单调递增序号 + 当前账号 identity（稳定标识）。
  // 响应（.then / .catch）仅当序号仍是当前有效序号且账号 identity 与发起时一致才应用，
  // 否则丢弃（不 applyValuationResult / 不重绘 Treemap / 卡片 / 不结束 loading）。
  const myValueSeq = ++_valueReqSeq;
  const myValueIdentity = currentOptimizeIdentity();
  _valueReqIdentity = myValueIdentity;
  globalThis.clearStaleExampleResults?.();
  // 只更新估值卡片为请求中态；不触碰优化结果区域
  setTotalValueCard('loading');
  document.getElementById('sumCount').textContent = String(data.length);
  // holdings_all：完整持仓（含 0 股）仅供落库；tickers / shares 仍只含正股估值子集。
  callPortfolioValueApi(tickers, shares, allHoldings).then(apiResult => {
    // 响应归属校验：序号已非当前有效序号（旧请求迟到）或账号已切换/登出 → 丢弃响应，
    // 不应用结果 / 不重绘 Treemap / 卡片 / 不结束 loading（loading 由当前有效请求或 auth 清理边界负责）。
    if (myValueSeq !== _valueReqSeq || myValueIdentity !== currentOptimizeIdentity()) {
      return;
    }
    const st = applyValuationResult(apiResult);
    // 服务端额度元数据（value_quota）回填剩余次数与恢复时间；游客/登录都适用
    applyValueQuota(apiResult.value_quota);
    // C6A 消费者统一：文案与持久化提示按后端机器字段分流，判据不再用 ok/partial
    // 二值推断。st 来自 applyValuationResult（input.valuation_status）：
    //   'ok'    → complete：正式 POST DTO 已应用为当前估值（Treemap/卡片/rows 已更新）。
    //   'empty' → 持仓已清空、当前估值已清除（NAV 保留）。
    //   'partial' / 'incomplete' / 'fx_unavailable' → failure：未形成新的完整估值；
    //       旧成功 Snapshot 展示保留；holdings 保存结果按 holdings_saved 表达。
    const isComplete = (st === 'ok');
    // C6A：failure（partial/incomplete/fx_unavailable，含 st 为 null 的异常形状）时
    // 状态源未被本次请求触碰，结束 loading 并按状态源重绘卡片——恢复 loading 前
    // 显示（旧成功 Snapshot 或 '—' 空态），不得停留「计算中…」。empty 已在
    // applyValuationResult 内显式清状态源（'—'），complete 已写入新 Snapshot，均无需重绘。
    if (!isComplete && st !== 'empty' && typeof repaintTotalValueCard === 'function') {
      repaintTotalValueCard();
    }
    const note = document.getElementById('sumNote');
    let text;
    if (isComplete) {
      text = buildCompleteValueText(apiResult);
    } else {
      text = buildFailureValueText(st, apiResult, observationsOnly);
    }
    if (note) note.textContent = text;
    // 阶段 J1：组合信息摘要的保存结果标记。C6A 语义收口：
    //   仅 complete 且后端确认估值已落库 → 'saved'；
    //   partial / all-unvalued / empty 不改保存标记（holdings 已保存但估值未新存，
    //   旧标记语义未被推翻）；仅 complete 且保存状态异常 → 'failed'。
    if (currentUser && typeof setPortfolioInfoSaveState === 'function') {
      if (isComplete && apiResult.current_valuation_saved) setPortfolioInfoSaveState('saved');
      else if (isComplete && !apiResult.current_valuation_saved) setPortfolioInfoSaveState('failed');
    }
    // K1B：持仓落库（complete/partial/all-unvalued/empty 均 holdings_saved=true）
    // → 标记已落库持仓并自动重试一次暂缓的 Proxy 快照。
    if (apiResult.holdings_saved && typeof mvMarkHoldingsPersisted === 'function') mvMarkHoldingsPersisted();
    // YTD 串行接入：估值成功后才发起 /portfolio-ytd，并把 loading 结束点一并交给它。
    // 传入本次请求的序号与 identity，保证旧请求的迟到 YTD 响应不得覆盖新结果。
    finishValueWithYtd(myValueSeq, myValueIdentity, tickers, shares, allHoldings);
  }).catch(err => {
    // 迟到/乱序错误（HTTP 错误 / JSON 解析 / fetch 异常 / stale-write 409）：
    // 同序号 + identity 守卫，旧请求错误不得显示给新账号 / 游客会话。
    if (myValueSeq !== _valueReqSeq || myValueIdentity !== currentOptimizeIdentity()) {
      return;
    }
    // 失败反馈（卡片 / Treemap 恢复 + #sumNote 文案 + toast）统一由专用 helper 承担；
    // 返回后仅收尾本轮在途态，语句顺序与提取前逐字一致。
    handleValueCalculationFailure(err);
    finishCalcValue();
  });
}

// 组合市值请求失败的用户反馈映射：先按状态源恢复卡片与既有 Treemap，再把失败结果
// 映射为 #sumNote 文案与 toast（stale-write 409 与普通失败使用不同 message key）。
// 自 doCalculateValue 的错误分支提取：入参只有 err，无返回值，DOM 写入顺序与
// RZLang.t 求值次数 / 先后完全保持；收尾（finishCalcValue）仍留在调用方。
function handleValueCalculationFailure(err) {
  // 失败 / stale-write（409）：不覆盖任何已有成功估值或优化结果。
  // C6A：409（stale_write/row_missing）时明确结束「计算中」并按状态源重绘卡片、
  // 重绘既有 Treemap（本次请求从未更新过状态源/Treemap，重绘即恢复旧成功展示）。
  const isStaleWrite = !!(err && err.status === 409);
  if (typeof repaintTotalValueCard === 'function') repaintTotalValueCard();
  if (typeof renderTreemapFromState === 'function') renderTreemapFromState();
  const note = document.getElementById('sumNote');
  // stale-write 文案同样按「卡片状态源是否实际持有 Snapshot」分支：无旧 Snapshot
  // 时不得声称「仍显示上次成功估值」（此时卡片恢复为 '—' 空态）。
  const hadPrevSnapshot = (typeof hasCurrentValuationSnapshotDisplay === 'function')
    ? hasCurrentValuationSnapshotDisplay() : false;
  if (note) {
    note.textContent = isStaleWrite
      ? (hadPrevSnapshot
        ? RZLang.t('portfolio.valuation.result.staleWritePrev')
        : RZLang.t('portfolio.valuation.result.staleWriteNoPrev'))
      : RZLang.t('portfolio.valuation.result.failed');
  }
  showMsg(isStaleWrite
    ? RZLang.t('portfolio.valuation.toast.staleWrite')
    : (err.message || RZLang.t('portfolio.valuation.toast.failed')), 'warn');
}

// C6A 消费者统一：complete 分支文案与 fail-closed 保存提示（自 doCalculateValue 提取，
// 行为与原内联块逐字一致：showPersistenceWarning 先于 toast，#sumNote 落写由调用方负责）。
function buildCompleteValueText(apiResult) {
  let text;
  if (currentUser) {
    // complete 时 current_valuation_saved 恒为 true（后端 compose 契约）；若缺失
    // 则不声称估值已保存（fail-closed 表述）。
    text = apiResult.current_valuation_saved
      ? RZLang.t('portfolio.valuation.result.completeSaved')
      : RZLang.t('portfolio.valuation.result.completeSaveUnknown');
    if (!apiResult.current_valuation_saved) showPersistenceWarning();
  } else {
    text = RZLang.t('portfolio.valuation.result.completeGuest');
  }
  showMsg(RZLang.t('portfolio.valuation.toast.complete'), 'ok');
  return text;
}

// C6A 消费者统一：failure 分支文案（empty / partial / incomplete / fx_unavailable，
// st 为 null 的异常形状走最末分支），判据不用 ok/partial 二值推断。
// observationsOnly：本次请求的估值子集为空、只有 0 股观察证券 → empty 语义是「当前无实际
// 持仓」，不是「持仓被清空」。此时复用既有「暂无持仓」文案，绝不声称已清空（不新增 key）。
function buildFailureValueText(st, apiResult, observationsOnly) {
  if (st === 'empty') {
    if (observationsOnly) {
      showMsg(RZLang.t('portfolio.treemap.empty.noHoldings'), 'ok');
      return RZLang.t('portfolio.treemap.empty.noHoldings');
    }
    showMsg(RZLang.t('portfolio.valuation.toast.empty'), 'ok');
    return RZLang.t('portfolio.valuation.result.emptyCleared');
  }
  if (st === 'partial') {
    // failure DTO：holdings_saved 仅指持仓已保存；current_valuation_saved=false
    // → 绝不声称「最新总市值已保存」。仅当卡片状态源实际持有 Snapshot total 时
    // 才可提及「仍显示上次成功估值」（hasCurrentValuationSnapshotDisplay 只读谓词）；
    // 无旧 Snapshot（首次计算即 partial）时不得声称存在旧展示。
    const hadPrev = (typeof hasCurrentValuationSnapshotDisplay === 'function')
      ? hasCurrentValuationSnapshotDisplay() : false;
    let text;
    if (currentUser) {
      text = apiResult.holdings_saved
        ? (hadPrev
          ? RZLang.t('portfolio.valuation.result.partialSavedPrev')
          : RZLang.t('portfolio.valuation.result.partialSavedNoPrev'))
        : (hadPrev
          ? RZLang.t('portfolio.valuation.result.partialPrev')
          : RZLang.t('portfolio.valuation.result.partialPlain'));
    } else {
      text = RZLang.t('portfolio.valuation.result.partialPlain');
    }
    showMsg(RZLang.t('portfolio.valuation.toast.unfinished'), 'warn');
    return text;
  }
  // incomplete / fx_unavailable / 其他：未形成可保存的完整估值。
  const hadPrev = (typeof hasCurrentValuationSnapshotDisplay === 'function')
    ? hasCurrentValuationSnapshotDisplay() : false;
  const text = currentUser
    ? (apiResult.holdings_saved
      ? (hadPrev
        ? RZLang.t('portfolio.valuation.result.incompleteSavedPrev')
        : RZLang.t('portfolio.valuation.result.incompleteSavedNoPrev'))
      : (hadPrev
        ? RZLang.t('portfolio.valuation.result.incompletePrev')
        : RZLang.t('portfolio.valuation.result.incompletePlain')))
    : RZLang.t('portfolio.valuation.result.incompletePlain');
  showMsg(RZLang.t('portfolio.valuation.toast.unfinished'), 'warn');
  return text;
}

// 估值成功后的 YTD 串行收尾：沿用同一批 tickers/shares/holdings_all 请求数据，
// 复用 callPortfolioYtdApi 的鉴权（Worker 注入 Origin Secret / UID）与失败收敛。
// 序号 + identity 守卫与估值链同构：旧请求的迟到响应一律丢弃，不覆盖新结果。
// YTD 完成或失败后才结束本次 loading（finishCalcValue），但估值结果不受影响。
function finishValueWithYtd(seq, identity, tickers, shares, allHoldings) {
  const stillCurrent = () => seq === _valueReqSeq && identity === currentOptimizeIdentity();
  if (typeof callPortfolioYtdApi !== 'function' || typeof applyPortfolioYtd !== 'function' || !tickers.length) {
    finishCalcValue();
    return;
  }
  callPortfolioYtdApi(tickers, shares, allHoldings).then(result => {
    if (!stillCurrent()) return;
    applyPortfolioYtd(result);
  }).catch(() => {
    if (!stillCurrent()) return;
    applyPortfolioYtd({ status: 'data_unavailable' });
  }).then(() => {
    if (stillCurrent()) finishCalcValue();
  });
}

function finishCalcValue() {
  _valueInFlight = false;
  _valueReqIdentity = null;   // 请求已结束：清除模块级归属，避免被视为仍 active
  // 由 updateValueQuotaButton 统一恢复（若额度已用完则保持禁用 + 倒计时）
  updateValueQuotaButton();
  const optBtn = document.querySelector('.btn-calc');
  if (optBtn) { optBtn.disabled = false; optBtn.style.opacity = '1'; }
  updateGuestCalcButton();
}

// config.js 里若仍是占位符（含 YOURDOMAIN / YOUR_）则视为“未配置”，回退本地 server。
// 只有填了真实后端地址时才用配置值，保证本地测试与生产部署都不踩坑。
const _cfgApi = window.PORTFOLIO_CONFIG && window.PORTFOLIO_CONFIG.API_URL;
const API_URL = (_cfgApi && !/YOURDOMAIN|YOUR_/i.test(_cfgApi)) ? _cfgApi : 'http://localhost:6789/optimize';

// 阶段 C：纯估值端点（POST /portfolio-value，仅更新组合市值）。与 API_URL 同源派生：
// /api/optimize → /api/portfolio-value；本地 server /optimize → /portfolio-value。
const PORTFOLIO_VALUE_URL = API_URL.replace(/\/optimize$/, '/portfolio-value');
