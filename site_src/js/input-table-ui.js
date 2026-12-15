// public/js/input-table-ui.js — 输入表格 UI（B9-2 自 index.html 主内联脚本物理迁移）。
//
// 职责（仅 Input Table 输入行管理）：
//   - 行数状态与上下限常量：DEFAULT_ROWS / rowCount / MIN_ASSET_ROWS / MAX_ASSET_ROWS；
//   - 行管理：updateAddButton / initTable / addRow / removeRow / renumberRows；
//   - 行验证清除：clearRowValidation / clearAllRowValidation；
//   - 输入采集：getCurrentTickers / parseShares / getInputData / getHoldingsForPersist。
//
// classic 全局脚本：与主内联脚本同一全局词法环境。addRow / removeRow 为顶层
// function，portfolio.js（本文件之后加载）以全局引用 monkey-patch。本文件不引入
// 模块机制或严格模式，不直接访问 Firebase，无网络、storage、timer 或保存副作用，
// 加载期不写入 DOM。

// ═════════════════════════════════════
// 1. 输入表格管理
// ═════════════════════════════════════
const DEFAULT_ROWS = 10;
let rowCount = 0;
// 标的数量上下限：必须与 Worker OPTIMIZE_MAX_TICKERS=50 / Oracle MAX_TICKERS=50 一致，
// 前端在此先拦截，避免「第 51+ 行/单行」被后端 400 拒收时没有任何逐行反馈（0001.hk 无反应根因）。
const MIN_ASSET_ROWS = 2;
const MAX_ASSET_ROWS = 50;

// 行数变化后同步「添加一行」按钮可用态：达到上限即禁用并给出提示能力
function updateAddButton() {
  const btn = document.querySelector('.btn-add');
  if (!btn) return;
  btn.disabled = rowCount >= MAX_ASSET_ROWS;
}

function initTable() {
  const tbody = document.getElementById('inputTbody');
  tbody.innerHTML = '';
  rowCount = 0; // 重置行号，避免重复调用时编号错乱
  // 预填默认示例组合（落地即显示）：8 只 ETF（示例股数；mv 为演示用市值，非实时价格）
  const defaults = [
    { t: 'GLD',   s: 100,  mv: 100000 },
    { t: 'QQQ',   s: 200,  mv: 100000 },
    { t: 'VTI',   s: 150,  mv: 100000 },
    { t: 'TLT',   s: 120,  mv: 100000 },
    { t: 'HYG',   s: 300,  mv: 100000 },
    { t: 'EEM',   s: 400,  mv: 100000 },
    { t: 'IWM',   s: 250,  mv: 100000 },
    { t: 'DBC',   s: 500,  mv: 100000 }
  ];
  defaults.forEach(d => addRow(d.t, d.s));
  // 首屏默认示例渲染完成：解除 dirty 抑制并兜底复位（示例非用户编辑）。
  if (typeof mvPrefillSuppressDirty !== 'undefined') mvPrefillSuppressDirty = false;
  if (typeof resetHoldingsClientDirty === 'function') resetHoldingsClientDirty();
  // 阶段 I：以真实持仓初始化本次优化池（默认全部持仓进入；排除状态/额外 Tag 跨会话清空）。
  if (typeof initOptimizationPool === 'function') initOptimizationPool();
  // 阶段 I（持久化）：登录用户的恢复在 loadUserPortfolio → prefillHoldings 中完成
  // （账号配置优先，且需 Firebase 登录确认 + preferences 与 holdings 均就绪）。游客不持久化，
  // 刷新后回到默认示例，此处不做恢复。
  // 绑定经典 MV 个股篮子拖放区（仅一次）。
  if (typeof bindMvDropZones === 'function') bindMvDropZones();
}

// 输入改变后立即清除该行旧验证结果（状态回到待验证）。
function clearRowValidation(tr) {
  if (!tr) return;
  tr.classList.remove('row-valid', 'row-warning', 'row-error');
  const inp = tr.querySelector('.inp-ticker');
  if (inp) inp.setAttribute('aria-invalid', 'false');
  const old = tr.querySelector('.row-validation');
  if (old) old.textContent = '';
  // J2：输入变化即清除旧成功指示器（含可访问文本），旧成功结论不得比输入活得久。
  const okLabel = tr.querySelector('.row-ok-label');
  if (okLabel) okLabel.textContent = '';
}

function clearAllRowValidation() {
  document.querySelectorAll('#inputTbody tr').forEach(function (tr) {
    tr.classList.remove('row-valid', 'row-warning', 'row-error');
    const inp = tr.querySelector('.inp-ticker');
    if (inp) inp.setAttribute('aria-invalid', 'false');
    const v = tr.querySelector('.row-validation');
    if (v) v.textContent = '';
    const okLabel = tr.querySelector('.row-ok-label');
    if (okLabel) okLabel.textContent = '';
  });
}

function buildTickerCell(tr, tickerVal) {
  const tdTicker = document.createElement('td');
  // J2：ticker 输入 + 紧凑成功指示器（输入框右侧小勾，预留固定宽度避免布局跳动）。
  const tickerSlot = document.createElement('span');
  tickerSlot.className = 'inp-ticker-slot';
  const inpTicker = document.createElement('input');
  inpTicker.type = 'text';
  inpTicker.className = 'inp-ticker';
  inpTicker.setAttribute('data-i18n-placeholder', 'portfolio.input.tickerPlaceholder');
  inpTicker.placeholder = RZLang.t('portfolio.input.tickerPlaceholder');
  inpTicker.value = tickerVal;
  inpTicker.setAttribute('aria-describedby', 'tickerFormatHelp');
  // 输入改变：立即清除旧验证结果，状态回到待验证（不靠颜色单通道）
  inpTicker.addEventListener('input', function () { clearRowValidation(tr); });
  // client holdings dirty：用户真实编辑 ticker → 标记（restore / init 期间被 suppress 抑制）。
  inpTicker.addEventListener('input', function () {
    if (typeof mvPrefillSuppressDirty === 'undefined' || !mvPrefillSuppressDirty) {
      if (typeof markHoldingsClientDirty === 'function') markHoldingsClientDirty();
    }
  });
  // K1B 补丁：另挂独立监听，同步该行代理单元格的 dataset.ticker 为规范化值（trim+大写，
  // 与 getInputData 同标准），确保 onRepChange / syncRepOptions 的 member key 与
  // collectPreferencesFromUI 的 getInputData 交集一致，避免 raw ticker 与 normalized
  // ticker 不一致导致 representative_links 被过滤/回写为空。
  inpTicker.addEventListener('input', function () {
    _syncRepresentativeTickerDataset(tr, inpTicker.value.trim().toUpperCase());
  });
  // 行内改 ticker（不增删行）：立即协调本地 holding 来源，旧 holding 不再进入下一次请求；
  // 同时使上一轮权威优化池与风险分析结果失效。不发后端请求、不扣额度。
  let lastTickerNorm = String(tickerVal || '').trim().toUpperCase();
  inpTicker.addEventListener('input', function () {
    const nextNorm = inpTicker.value.trim().toUpperCase();
    if (nextNorm === lastTickerNorm) return;
    const prevNorm = lastTickerNorm;
    lastTickerNorm = nextNorm;
    if (typeof mvPrefillSuppressDirty !== 'undefined' && mvPrefillSuppressDirty) return;
    if (!nextNorm) return; // 中间清空态留到 change 收敛，避免逐字符产生碎片标的
    if (typeof replaceHoldingInOptimizationPool === 'function') {
      replaceHoldingInOptimizationPool(prevNorm, nextNorm);
    }
    _syncOverridesToHoldings([prevNorm], [nextNorm]);
    if (typeof invalidateRiskAnalysisResult === 'function') invalidateRiskAnalysisResult();
  });
  // 编辑完成（blur / Enter）：复用既有 syncRepOptions 收敛 representative_links 与篮子。
  inpTicker.addEventListener('change', function () {
    if (typeof syncRepOptions === 'function') syncRepOptions();
    if (typeof invalidateRiskAnalysisResult === 'function') invalidateRiskAnalysisResult();
    // 录入完成自动验证：与 Enter 共用同一函数；正式/虚拟持仓同链。
    if (typeof validateTickerRow === 'function') validateTickerRow(tr, inpTicker);
  });
  // Enter 触发同一验证函数（不复制逻辑）；不 preventDefault——表单无默认提交行为需拦截。
  inpTicker.addEventListener('keydown', function (e) {
    if (e && e.key === 'Enter' && typeof validateTickerRow === 'function') {
      validateTickerRow(tr, inpTicker);
    }
  });
  tickerSlot.appendChild(inpTicker);
  const okInd = document.createElement('span');
  okInd.className = 'row-ok-indicator';
  okInd.setAttribute('aria-hidden', 'true');
  tickerSlot.appendChild(okInd);
  const okLabel = document.createElement('span');
  okLabel.className = 'row-ok-label';   // 视觉隐藏的可访问文本（成功后写「证券代码已验证」）
  tickerSlot.appendChild(okLabel);
  tdTicker.appendChild(tickerSlot);
  const valDiv = document.createElement('div');
  valDiv.className = 'row-validation';
  tdTicker.appendChild(valDiv);
  tr.appendChild(tdTicker);
}

// 统一代理设置入口的单元格构造（从 addRow 提取，单一职责：构建该行代理控件 DOM）。
// 假定调用方（addRow）已确认 isRepUiEnabled()，本函数自行创建并追加 .rep-cell 到 tr。
// 完整保留：统一代理 input + datalist + 添加/更新按钮 + 当前代理展示 + 删除按钮 + hint，
// 以及所有 class / dataset / aria / title / 事件绑定 / 删除按钮默认隐藏态。
function buildRepCell(tr, tickerVal) {
  const tdRep = document.createElement('td');
  tdRep.className = 'rep-cell';
  tdRep.setAttribute('aria-label', RZLang.t('portfolio.input.proxyAriaPrefix') + tickerVal + RZLang.t('portfolio.input.proxyAriaSuffix'));
  // K1B 补丁：dataset.ticker 存规范化值（trim+大写，与 getInputData 同标准），
  // 使代表关系的 member key / syncRepOptions 的 cur 与 collectPreferencesFromUI 的
  // getInputData() ticker 交集使用同一 normalization，杜绝 raw/前后空格 ticker 导致关系被丢弃。
  tdRep.dataset.ticker = tickerVal.trim().toUpperCase();
  const wrap = document.createElement('div');
  wrap.className = 'rep-custom'; // 复用既有布局样式（flex）
  const inp = document.createElement('input');
  inp.type = 'text';
  inp.className = 'rep-custom-input'; // 复用既有输入框样式
  inp.maxLength = 20;
  inp.setAttribute('list', 'repDl-' + rowCount);
  inp.placeholder = RZLang.t('portfolio.representative.inputPlaceholder');
  inp.setAttribute('aria-label', RZLang.t('portfolio.representative.inputAria') + tickerVal);
  inp.dataset.ticker = tickerVal.trim().toUpperCase();
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'rep-custom-btn rep-action-btn'; // 复用既有按钮样式 + 标识类
  btn.textContent = RZLang.t('portfolio.representative.add');
  btn.setAttribute('aria-label', RZLang.t('portfolio.representative.addAria') + ' ' + tickerVal);
  btn.addEventListener('click', function () { onRepChange(inp); });
  inp.addEventListener('keydown', function (e) { if (e && e.key === 'Enter') { e.preventDefault(); onRepChange(inp); } });
  const cur = document.createElement('span');
  cur.className = 'rep-current';
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'rep-custom-btn rep-del-btn'; // 复用既有按钮样式
  del.textContent = '×';
  del.title = RZLang.t('portfolio.representative.deleteTitle');
  del.setAttribute('aria-label', RZLang.t('portfolio.representative.deleteAria') + ' ' + tickerVal);
  del.style.display = 'none';
  del.addEventListener('click', function () { onRepDelete(del); });
  wrap.appendChild(inp);
  wrap.appendChild(btn);
  wrap.appendChild(cur);
  wrap.appendChild(del);
  tdRep.appendChild(wrap);
  const dl = document.createElement('datalist');
  dl.className = 'rep-dl';
  dl.id = 'repDl-' + rowCount;
  tdRep.appendChild(dl);
  const repHint = document.createElement('div');
  repHint.className = 'rep-hint';
  tdRep.appendChild(repHint);
  tr.appendChild(tdRep);
}

function addRow(ticker, shares) {
  // 数量上限守卫：已达上限时拒绝新增并明确提示（避免发出后端必拒的 31+ 请求）
  if (rowCount >= MAX_ASSET_ROWS) {
    showMsg(RZLang.t('portfolio.input.maxRowsPrefix') + MAX_ASSET_ROWS + RZLang.t('portfolio.input.maxRowsSuffix'), 'warn');
    updateAddButton();
    return;
  }
  const tbody = document.getElementById('inputTbody');
  rowCount++;
  const tr = document.createElement('tr');
  tr.dataset.idx = rowCount;
  const tickerVal = ticker || '';
  const sharesVal = shares != null ? shares : '';
  // 用 DOM API 构造单元格，避免 innerHTML 注入风险（ticker/shares 来自用户输入）
  const tdNum = document.createElement('td');
  tdNum.className = 'row-num';
  tdNum.textContent = rowCount;
  tr.appendChild(tdNum);

  buildTickerCell(tr, tickerVal);

  const tdValue = document.createElement('td');
  const inpValue = buildSharesInput(sharesVal);
  tdValue.appendChild(inpValue);
  tr.appendChild(tdValue);

  // 独立「虚拟持仓」列（登录 / 游客都有）：位于股数列之后、代理列之前。
  // 状态完全由 shares 推导（shares === 0 ⇔ checked + readonly），不新增任何持仓字段。
  // 离线沙箱按函数粒度抽取 addRow 时不加载列构造器：沿用本文件既有 helper 守卫惯例回退。
  if (typeof buildVirtualHoldingCell === 'function') buildVirtualHoldingCell(tr, sharesVal);

  // 统一代理设置入口：仅登录用户显示（游客由 isRepUiEnabled 门禁完全不渲染）。
  // DOM 构建提取到 buildRepCell（验证逻辑在 representative-links-ui.js：onRepChange / onRepDelete）。
  if (isRepUiEnabled()) {
    buildRepCell(tr, tickerVal);
  }

  const tdBtn = document.createElement('td');
  const btnDel = document.createElement('button');
  btnDel.className = 'btn-del';
  btnDel.setAttribute('data-i18n-title', 'portfolio.input.deleteRowTitle');
  btnDel.title = RZLang.t('portfolio.input.deleteRowTitle');
  btnDel.textContent = '×';
  btnDel.onclick = function() { removeRow(this); };
  tdBtn.appendChild(btnDel);
  tr.appendChild(tdBtn);  tbody.appendChild(tr);
  updateAddButton();
  // 阶段 I：真实持仓变化后增量协调优化池（不污染排除状态/额外 Tag）。
  if (typeof reconcileOptimizationPoolWithHoldings === 'function') reconcileOptimizationPoolWithHoldings();
  // client holdings dirty：用户真实新增一行（restore / init 期间被 suppress 抑制，不误置）。
  if ((typeof mvPrefillSuppressDirty === 'undefined' || !mvPrefillSuppressDirty)
      && typeof markHoldingsClientDirty === 'function') {
    markHoldingsClientDirty();
  }
}

// 持仓 / 行内 ticker 变化后，上一轮风险结果不再是当前组合的结果：
// 只清空展示，不自动发起风险请求、不扣额度。
function invalidateRiskAnalysisResult() {
  if (typeof window !== 'undefined' && window.RZRiskAnalysis
      && typeof window.RZRiskAnalysis.invalidate === 'function') {
    window.RZRiskAnalysis.invalidate();
  }
}

// 把规范化 ticker 同步到本行 representative 相关 DOM 的 dataset.ticker。
// 仅此职责：不改 override、不动优化池、无网络、无状态；两个目标独立判空，保持原顺序。
function _syncRepresentativeTickerDataset(tr, normalizedTicker) {
  const td = tr.querySelector('.rep-cell');
  if (td) td.dataset.ticker = normalizedTicker;
  const ri = tr.querySelector('.rep-input, .rep-custom-input');
  if (ri) ri.dataset.ticker = normalizedTicker;
}

// 持仓 ticker 集合变化后，永久删除被移除 ticker 对应的预期收益调整。
// 只处理 removed：新增 ticker 不继承任何旧值。canonicalize（trim + 大写 + 去重）后比较，
// 故大小写调整与等价 normalization 不会被误判为删除。仅在实际删除后刷新 override 区。
function _syncOverridesToHoldings(beforeTickers, afterTickers) {
  if (typeof mvCurrentOverrides === 'undefined') return 0;
  const canon = function (arr) {
    const seen = {}, out = [];
    (Array.isArray(arr) ? arr : []).forEach(function (t) {
      const k = String(t == null ? '' : t).trim().toUpperCase();
      if (k && !seen[k]) { seen[k] = 1; out.push(k); }
    });
    return out;
  };
  const afterSet = {}, afterList = canon(afterTickers);
  afterList.forEach(function (k) { afterSet[k] = 1; });
  let removedCount = 0;
  canon(beforeTickers).forEach(function (k) {
    if (afterSet[k]) return;
    Object.keys(mvCurrentOverrides).forEach(function (ovk) {
      if (String(ovk).trim().toUpperCase() === k) {
        delete mvCurrentOverrides[ovk];
        removedCount += 1;
      }
    });
  });
  if (removedCount > 0 && typeof renderOverrideRows === 'function') renderOverrideRows();
  return removedCount;
}

function removeRow(btn) {
  const tr = btn.closest('tr');
  if (tr && document.querySelectorAll('#inputTbody tr').length > 1) {
    const beforeTickers = (typeof getCurrentTickers === 'function') ? getCurrentTickers() : null;
    tr.remove();
    renumberRows();
    // 阶段 I：真实持仓删除后增量协调优化池（含 IV.7 额外身份转换）。
    if (typeof reconcileOptimizationPoolWithHoldings === 'function') reconcileOptimizationPoolWithHoldings();
    // representative_links 收敛由 portfolio.js 的 removeRow patch 统一调用 syncRepOptions()，
    // 此处不重复调用（避免双次重绘）；只负责使上一轮风险结果失效。
    if (typeof invalidateRiskAnalysisResult === 'function') invalidateRiskAnalysisResult();
    // client holdings dirty：用户真实删除一行 → 标记。
    if (typeof markHoldingsClientDirty === 'function') markHoldingsClientDirty();
    // 删除行的 ticker 若带有预期收益调整，永久删除该调整（canonical 比较）。
    // getCurrentTickers 缺失（裁剪沙箱）时不触发同步；真实页面恒可用。
    if (beforeTickers) {
      _syncOverridesToHoldings(beforeTickers, getCurrentTickers());
    }
  }
}

function renumberRows() {
  const rows = document.querySelectorAll('#inputTbody tr');
  rows.forEach((tr, i) => {
    tr.dataset.idx = i + 1;
    tr.querySelector('.row-num').textContent = i + 1;
  });
  rowCount = rows.length;
  updateAddButton();
}

// ── 证券代表关系（阶段 2）：纯前端逻辑 ──

// 当前输入表中的所有有效证券（大写、去空、去重顺序保留）。
// 代表下拉选项与校验作用域均以它为准，不依赖任何后端数据。
function getCurrentTickers() {
  const rows = document.querySelectorAll('#inputTbody tr');
  const out = [];
  const seen = {};
  rows.forEach(function (tr) {
    const inp = tr.querySelector('.inp-ticker');
    if (!inp) return;
    const t = (inp.value || '').trim().toUpperCase();
    if (t && !seen[t]) { seen[t] = 1; out.push(t); }
  });
  return out;
}

// ═════════════════════════
// 2. 核心计算
// ═════════════════════════
// 解析股数：支持 "24+13" 这类「若干笔加总」写法 → 37；小数股（如 0.5 / 100.25）合法；
// 非法（空 / 非数字 / NaN / 非有限）一律返回 NaN，由调用方拒绝。
function parseShares(s) {
  s = (s || '').toString().trim();
  if (!s) return NaN;
  if (s.indexOf('+') !== -1) {
    const parts = s.split('+');
    let sum = 0;
    for (const p of parts) {
      const n = parseFloat(p);
      if (!isFinite(n)) return NaN;
      sum += n;
    }
    return sum;
  }
  return parseFloat(s);
}

function getInputData() {
  const rows = document.querySelectorAll('#inputTbody tr');
  const data = [];
  rows.forEach(tr => {
    const ticker = tr.querySelector('.inp-ticker').value.trim().toUpperCase();
    const shStr = tr.querySelector('.inp-shares').value.trim();
    const shares = parseShares(shStr);
    // 校验：ticker 合法 + 股数为有限正数（拒绝 NaN / Infinity / 负数 / 零）
    if (ticker && isFinite(shares) && shares > 0) {
      data.push({ ticker, shares });
    }
  });
  return data;
}

// 完整持仓访问器：保存 / 恢复语义 / 代理关系 ticker 范围（含 shares = 0 的观察证券）。
// 与 getInputData() 的职责分工（唯一真源，不得互相替代）：
//   - getHoldingsForPersist：用户声明的全部合法行（shares >= 0），只供 holdings 落库、
//     恢复后回填与代表关系成员范围；绝不参与任何估值 / 市值 / 权重 / 收益 / 风险计算。
//   - getInputData：仅 shares > 0 的当前实际持仓子集，供当前估值与组合级指标。
// 判定与 getInputData 同标准（ticker trim+大写、parseShares 解析），只把下界从 > 0 放到
// >= 0：负数 / NaN / Infinity / 空 ticker 行一律不计入（不存在「负股数持仓」）。
function getHoldingsForPersist() {
  const rows = document.querySelectorAll('#inputTbody tr');
  const out = [];
  rows.forEach(tr => {
    const ticker = tr.querySelector('.inp-ticker').value.trim().toUpperCase();
    const shares = parseShares(tr.querySelector('.inp-shares').value.trim());
    if (ticker && isFinite(shares) && shares >= 0) {
      out.push({ ticker, shares });
    }
  });
  return out;
}

// 合法持仓 ticker 集合（含 shares = 0 的虚拟持仓）：{ TICKER: true }。
// 唯一消费者是代表关系成员范围判定（portfolio.js collectPreferencesFromUI）：
// 虚拟持仓同样是「已保存持仓」，其代理关系不受当前估值子集限制。
// 抽为顶层 helper 让 portfolio.js 的成员判定保持单行委派（F4 行预算零余量）。
function getHoldingsTickerSet() {
  const set = {};
  try {
    getHoldingsForPersist().forEach(function (d) { if (d && d.ticker) set[d.ticker] = 1; });
  } catch (e) { return {}; }
  return set;
}

// ── 虚拟持仓列（shares === 0 的唯一前端表达）──────────────────────────────────
// 数据事实仍是 { ticker, shares }：勾选 ⇔ shares = 0。不新增 virtual / mode 字段，
// 不写入 holding 对象，不建立第二套状态；checkbox 只是 shares = 0 的可编辑入口。
// 本列在股数列之后、「添加代理」列之前，登录与游客都渲染（代理列游客隐藏不影响本列）。

// 该行是否已是虚拟持仓（shares 输入值为有限 0）。
function isVirtualHoldingRow(tr) {
  if (!tr) return false;
  const inp = tr.querySelector('.inp-shares');
  if (!inp) return false;
  const s = parseShares(String(inp.value == null ? '' : inp.value).trim());
  return isFinite(s) && s === 0;
}

// 应用一行的虚拟持仓视觉 / 可编辑状态：checked + readonly + muted 三者同步。
// readonly（非 disabled）：值仍可被辅助技术与表单读取，行内其它控件不受影响。
function applyVirtualHoldingState(tr, on) {
  if (!tr) return;
  const cb = tr.querySelector('.inp-virtual');
  const inp = tr.querySelector('.inp-shares');
  if (cb) cb.checked = !!on;
  if (inp) {
    if (on) {
      inp.value = 0;
      inp.readOnly = true;
      inp.classList.add('is-virtual');
      inp.setAttribute('aria-readonly', 'true');
    } else {
      inp.readOnly = false;
      inp.classList.remove('is-virtual');
      inp.removeAttribute('aria-readonly');
    }
  }
}

// 单元格构造：真实 checkbox + 可见 label（label 包裹实现整块可点、键盘可操作）。
function buildVirtualHoldingCell(tr, sharesVal) {
  const td = document.createElement('td');
  td.className = 'virtual-holding-cell';
  const label = document.createElement('label');
  label.className = 'virtual-holding-toggle';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.className = 'inp-virtual';
  const text = document.createElement('span');
  text.className = 'virtual-holding-label';
  text.setAttribute('data-i18n', 'portfolio.input.virtualHolding');
  text.textContent = RZLang.t('portfolio.input.virtualHolding');
  label.appendChild(cb);
  label.appendChild(text);
  td.appendChild(label);
  tr.appendChild(td);
  cb.addEventListener('change', function () { onVirtualHoldingToggle(tr, cb); });
  // 恢复 / 初始化：shares === 0 直接置为虚拟持仓，绝不弹确认（用户未主动切换）。
  const n = parseShares(String(sharesVal == null ? '' : sharesVal).trim());
  if (isFinite(n) && n === 0) applyVirtualHoldingState(tr, true);
}

// 用户切换勾选：勾选 → 一次轻量确认；取消 → 复选框回退、不改任何值、不标记 dirty。
// 取消勾选 → 无需确认，移除 readonly 并清空 0（不自动填 1 或任何正数）。
function onVirtualHoldingToggle(tr, cb) {
  if (!cb) return;
  if (!cb.checked) {
    applyVirtualHoldingState(tr, false);
    const inp = tr.querySelector('.inp-shares');
    if (inp) inp.value = '';
    if (typeof markHoldingsClientDirty === 'function') markHoldingsClientDirty();
    return;
  }
  openVirtualHoldingConfirm(function () {
    applyVirtualHoldingState(tr, true);
    if (typeof markHoldingsClientDirty === 'function') markHoldingsClientDirty();
    // ticker 未变：保留既有 validation 反馈，不清除、不重验、不伪造 row-valid。
  }, function () {
    cb.checked = false;   // 取消确认：恢复未选中，原 shares 与 readonly 状态一字不改
  });
}

// 首次勾选确认：复用页面既有 modal 机制（overlay / 遮罩点击 / Escape / focus），
// 不建立新框架，不持久化「已确认」状态（每次勾选都会再确认一次，恢复流程不经过此函数）。
let _virtualConfirmOnOk = null;
let _virtualConfirmOnCancel = null;

function openVirtualHoldingConfirm(onOk, onCancel) {
  const m = document.getElementById('virtualHoldingModal');
  if (!m) { if (typeof onOk === 'function') onOk(); return; }   // 节点缺失：不阻断功能
  _virtualConfirmOnOk = onOk;
  _virtualConfirmOnCancel = onCancel;
  m.style.display = 'flex';
  const box = document.getElementById('virtualHoldingBox');
  if (box && typeof box.focus === 'function') box.focus();
}

function confirmVirtualHolding() {
  const cb = _virtualConfirmOnOk;
  _virtualConfirmOnOk = null;
  _virtualConfirmOnCancel = null;
  closeVirtualHoldingModal();
  if (typeof cb === 'function') cb();
}

function closeVirtualHoldingConfirm() {
  const cb = _virtualConfirmOnCancel;
  _virtualConfirmOnOk = null;
  _virtualConfirmOnCancel = null;
  closeVirtualHoldingModal();
  if (typeof cb === 'function') cb();
}

function closeVirtualHoldingModal() {
  const m = document.getElementById('virtualHoldingModal');
  if (m) m.style.display = 'none';
}

// 是否存在「有 ticker、shares 为空、且未勾选虚拟持仓」的行。
// 供发送前门禁使用：这类行既不是实际持仓也不是虚拟持仓，不得静默保存为空值或 0。
function hasMissingSharesRow() {
  const rows = document.querySelectorAll('#inputTbody tr');
  for (const tr of rows) {
    const t = tr.querySelector('.inp-ticker');
    const s = tr.querySelector('.inp-shares');
    if (!t || !s) continue;
    if (!String(t.value || '').trim()) continue;
    if (String(s.value || '').trim()) continue;
    if (isVirtualHoldingRow(tr)) continue;
    return true;
  }
  return false;
}

// 股数输入框构造器（addRow 专用）：只创建 input 及其 dirty 监听；td 创建、tr 归属与
// append 仍由 addRow 负责，本函数不接触 td/tr/dataset。
function buildSharesInput(sharesVal) {
  const inpShares = document.createElement('input');
  inpShares.type = 'number';
  inpShares.className = 'inp-shares';
  inpShares.min = '0';
  inpShares.step = 'any';
  inpShares.setAttribute('data-i18n-placeholder', 'portfolio.input.sharesPlaceholder');
  inpShares.placeholder = RZLang.t('portfolio.input.sharesPlaceholder');
  inpShares.value = sharesVal;
  // client holdings dirty：用户真实编辑 shares → 标记（restore / init 期间被 suppress 抑制）。
  inpShares.addEventListener('input', function () {
    if (typeof mvPrefillSuppressDirty === 'undefined' || !mvPrefillSuppressDirty) {
      if (typeof markHoldingsClientDirty === 'function') markHoldingsClientDirty();
    }
  });
  return inpShares;
}
