// asset-validation-ui.js
//
// Phase 5B：从 public/index.html 抽取的资产行身份核对与逐行恢复 UI 逻辑。
// 经典脚本（非 ES module）：以下函数保持全局名称、参数、返回值与副作用不变。
//
// 运行期仍依赖 index.html 中的全局（不迁移）：
//   identityStatusKind / IDENTITY_WARN_STATUSES /
//   clearRowValidation / clearAllRowValidation / renumberRows / calculatePortfolio /
//   fmtNum（来自 ui-format.js）/ showMsg（来自 ui-messages.js）

// ── 阶段 C6A-2C：双输入适配总入口与 legacy 优先分发 ─────────────────────────────
//
// 本文件只持有「双输入总入口」与「legacy × authoritative 的分发器」；
// authoritative 的纯逻辑（识别 / View 映射 / 分类 / 文案 / 常量）全部在
// asset-validation-authoritative-adapter.js（本文件之前加载，经典脚本全局作用域共享）。
// 两者不得重复实现 authoritative 映射。

// 双输入适配唯一入口。返回 { source, rows }：
//   source: 'legacy'（原样数组，同一引用）| 'authoritative'（新 View 数组）| 'none'（空数组）
// legacy 绝对优先：只要 input.asset_validations 是数组（含空数组）即原样使用。
// all-unvalued 失败 DTO 的 input.holdings 只有 {ticker, shares}，但顶层 unvalued_rows
// 携带后端安全逐行机器码；作为第三优先级映射为 authoritative View，使失败原因在
// 对应输入行可见（复用同一份 drop_reason 文案 / class / 横幅，不新增文案与渲染分支）。
function adaptAssetValidationRows(apiResult) {
  const input = (apiResult && apiResult.input) || null;
  if (input && Array.isArray(input.asset_validations)) {
    return { source: 'legacy', rows: input.asset_validations };
  }
  if (input && holdingsCarryAuthoritativeStatuses(input.holdings)) {
    return adaptAuthoritativeAssetValidationRows(input.holdings);
  }
  if (apiResult && Array.isArray(apiResult.unvalued_rows) && apiResult.unvalued_rows.length) {
    return { source: 'authoritative',
             rows: adaptUnvaluedRowsToAssetValidationViews(apiResult.unvalued_rows) };
  }
  return { source: 'none', rows: [] };
}

// 统一行分类：legacy 走既有 identityStatusKind，future 走 authoritative 适配器。
// 归一为三值 valid / warning / unavailable——legacy 的 'error' 与 future 的
// 'unavailable' 同为「该行未被接受」，合并只为统一后续分支，
// 不改变 legacy 的 CSS 类 / aria-invalid / 文案任一结果。
function assetValidationRowKind(source, row) {
  if (source === 'legacy') {
    const k = identityStatusKind(row && row.validation_status);
    return (k === 'error') ? VIEW_STATUS_UNAVAILABLE : k;
  }
  if (source === 'authoritative') {
    return authoritativeRowKind(row);
  }
  return null;
}

// 行级失败文案。legacy 原样走 identityFailureMessage（含 validation_message 兜底）；
// future 只按 drop_reason 机器码映射（经 authoritative 适配器），绝不展示内部异常文本。
function assetValidationFailureMessage(source, a) {
  if (source === 'legacy') return identityFailureMessage(a);
  return authoritativeFailureMessage(a);
}

// 逐项证券身份核对渲染（已精简：不再单列「证券身份核对」总结区，逐行信息内联到输入行）。
// 本函数只负责两件事：① 旧结果兼容提示；② 组合级横幅（部分失败 / 全部失败各一条，
// 不重复列出各证券的错误原因——逐项错误已在对应输入行内展示）。
function renderAssetValidations(apiResult) {
  const input = (apiResult && apiResult.input) || null;
  // C6A-2C：legacy asset_validations 优先；否则回落 future authoritative holdings。
  const adapted = adaptAssetValidationRows(apiResult);

  // 旧结果兼容：无逐项身份字段 → 提示重新计算，不静默改写
  if (adapted.source === 'none') {
    if (input && input.holdings) {
      const warn = document.getElementById('identityLegacyWarn');
      if (warn) { warn.hidden = false; warn.textContent = RZLang.t('portfolio.validation.legacy.recalcHint'); }
    }
    const banner = document.getElementById('identityErrorBanner');
    if (banner) banner.hidden = true;
    return;
  }
  const warn = document.getElementById('identityLegacyWarn');
  if (warn) warn.hidden = true;

  const avs = adapted.rows;
  // 组合级横幅：仅失败时出现，且只给一条简洁提示，绝不重复列出各证券的错误原因。
  const errs = avs.filter(a => assetValidationRowKind(adapted.source, a) === 'unavailable');
  const banner = document.getElementById('identityErrorBanner');
  if (!banner) return;
  if (errs.length === 0) {
    banner.hidden = true;
  } else if (errs.length === avs.length) {
    banner.hidden = false;
    banner.textContent = RZLang.t('portfolio.validation.banner.allFailed');
  } else {
    banner.hidden = false;
    banner.textContent = RZLang.t('portfolio.validation.banner.partialFailed');
  }
}

// 用户点击「采用建议」：仅更新该行输入框为建议代码，不自动估值/优化/保存。
// 采用建议 = 用户明确接受该建议代码 → 记入 accepted_tickers，下次计算写入 identity_user_confirmed_at。
function adoptSuggestedTicker(rawTicker, suggested) {
  const rows = document.querySelectorAll('#inputTbody tr');
  rows.forEach(function (tr) {
    const inp = tr.querySelector('.inp-ticker');
    if (inp && inp.value.trim().toUpperCase() === String(rawTicker).toUpperCase()) {
      inp.value = suggested;
      clearRowValidation(tr);
    }
  });
  if (typeof window !== 'undefined') {
    window.__riskzoo_acceptedTickers = window.__riskzoo_acceptedTickers || new Set();
    window.__riskzoo_acceptedTickers.add(String(suggested).toUpperCase());
  }
  showMsg(RZLang.t('optimization.suggestedTickerUpdatedPrefix') + suggested + RZLang.t('optimization.suggestedTickerUpdatedSuffix'), 'info');
}

// Yahoo Finance 查询链接：只接受已编码的 ticker，绝不把任意用户文本直接拼进 URL。
// 长度上限防止用户把整段文本粘进代码框后生成一个畸形外链。
function yahooLookupUrl(query) {
  const q = String(query == null ? '' : query).trim().slice(0, 32);
  if (!q) return 'https://finance.yahoo.com/lookup';
  return 'https://finance.yahoo.com/lookup?s=' + encodeURIComponent(q);
}

// 逐行恢复操作：重试 / 修改代码 / 打开 Yahoo Finance 搜索 / 删除该资产。
// 只在该行确实被拒绝时出现——正常行挂一排按钮只会制造噪音。
function buildRowActions(tr, a) {
  const wrap = document.createElement('div');
  wrap.className = 'rv-actions';

  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'rv-act';
  retry.textContent = RZLang.t('portfolio.validation.action.retry');
  retry.onclick = function () { calculatePortfolio(); };
  wrap.appendChild(retry);

  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'rv-act';
  edit.textContent = RZLang.t('portfolio.validation.action.editTicker');
  edit.onclick = function () {
    const inp = tr.querySelector('.inp-ticker');
    if (!inp) return;
    clearRowValidation(tr);
    inp.focus();
    inp.select();
  };
  wrap.appendChild(edit);

  const search = document.createElement('a');
  search.className = 'rv-act';
  search.textContent = RZLang.t('portfolio.validation.action.searchYahoo');
  search.href = yahooLookupUrl(a.raw_ticker || a.normalized_ticker || '');
  search.target = '_blank';
  search.rel = 'noopener noreferrer';
  wrap.appendChild(search);

  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'rv-act rv-act-danger';
  del.textContent = RZLang.t('portfolio.input.deleteRowTitle');
  del.onclick = function () {
    if (document.querySelectorAll('#inputTbody tr').length > 1) {
      tr.remove();
      renumberRows();
    } else {
      const inp = tr.querySelector('.inp-ticker');
      const sh = tr.querySelector('.inp-shares');
      if (inp) inp.value = '';
      if (sh) sh.value = '';
      clearRowValidation(tr);
    }
  };
  wrap.appendChild(del);
  return wrap;
}

// ── 阶段 J2：身份失败文案统一映射（真实持仓行与额外优化标的两条链路共用）。
// 必须按结构化 validation_status 映射，不用字符串猜错误类型。
// 临时不可用 / HTTP 服务异常一律归入「稍后重试」，绝不描述为证券不存在或用户输入错误。
function identityFailureMessage(a) {
  const st = a && a.validation_status;
  if (st === 'invalid_format') return RZLang.t('portfolio.validation.failure.invalidFormat');
  if (st === 'temporary_unavailable' || st === 'error') return RZLang.t('portfolio.validation.failure.temporaryUnavailable');
  if (st === 'not_found' || st === 'metadata_unavailable') return RZLang.t('portfolio.validation.failure.notFound');
  if (st === 'invalid_suffix') return (a && a.validation_message) ? a.validation_message : RZLang.t('portfolio.validation.failure.invalidSuffix');
  // 其它结构化错误（如重复、价格类）：保留后端说明；无则通用兜底，仍指向「检查代码」。
  return (a && a.validation_message) ? a.validation_message : RZLang.t('portfolio.validation.failure.generic');
}

// 把 API 身份核对结果回填到输入行。
// 阶段 J2 压缩原则：
//   - 成功：输入框右侧紧凑绿色小勾 + 隐藏可访问文本「证券代码已验证」；名称/币种/价格等
//     身份详情默认折叠在轻量「查看身份」inline disclosure 中，不常驻展示大块内容；
//   - 警告：一行紧凑提示（值已被接受，仅提示），保留规范化确认按钮；
//   - 失败：输入行下方一至两行主体说明（统一三类文案），保留编辑/重试/查询/建议动作。
// 颜色 / 图标 / 文字 / role=alert / aria 多通道，不只靠颜色。不修改 asset_validations
// 契约与 accepted_tickers 写入条件；不把价格是否存在作为身份验证成功条件。

// 单行回填：把一个 validation result 按既有 valid/warning/error 分类应用到一行。
// 批量回填（applyRowValidationClasses）与录入时单行自动验证（validateTickerRow）
// 共用本函数，确保分类逻辑与 DOM/class/CSS 只有一份。调用方负责传入已匹配的 a。
function applyRowValidationToRow(tr, source, a) {
  const inp = tr.querySelector('.inp-ticker');
  if (!inp) return;
  const kind = assetValidationRowKind(source, a);
  const ok = (kind === 'valid');
  const warn = (kind === 'warning');
  tr.classList.add(ok ? 'row-valid' : (warn ? 'row-warning' : 'row-error'));
  // aria-invalid 只标真正被拒绝的输入；warning 的值被接受，标 invalid 属误报。
  inp.setAttribute('aria-invalid', (ok || warn) ? 'false' : 'true');
  const v = tr.querySelector('.row-validation');
  if (!v) return;
  v.textContent = '';
  const msg = document.createElement('div');
  msg.className = 'rv-msg';
  msg.setAttribute('role', 'alert');
  msg.setAttribute('aria-live', 'polite');
  // 成功/警告行在输入框右侧显示指示符；可访问文本经隐藏标签提供。
  const okLabel = tr.querySelector('.row-ok-label');
  if (okLabel) okLabel.textContent = ok ? RZLang.t('portfolio.validation.status.verified') : '';
  if (ok) { appendValidRowFeedback(v, msg, a); return; }
  if (warn) { appendWarningRowFeedback(v, msg, a, source); return; }
  appendFailedRowFeedback(tr, v, msg, a, source);
}

// ticker 录入完成时（change / Enter）的单行自动验证：正式持仓与虚拟持仓共用本函数。
// 复用既有能力：validateTickerApi（POST /validate-ticker 身份核对）+ applyRowValidationToRow
// （既有 valid/warning/error 分类）。绿色勾语义 = 证券代码已被系统识别并接受，
// 与 /validate-ticker 的 validation_status=valid 一致；不新增状态机/文案/class/API，
// 不碰 shares / checkbox / .is-virtual。
// 去重：_rvReqTicker 记录本行在途 ticker；Enter 紧接 change 同值跳过，请求结束清除以允许重试。
// 陈旧响应：回填前确认行仍在、input 当前值仍等于请求 ticker。
function validateTickerRow(tr, inp) {
  if (!tr || !inp) return;
  const raw = String(inp.value == null ? '' : inp.value).trim();
  if (!raw) return;                       // 空 ticker：不请求，保持无验证状态
  const key = raw.toUpperCase();
  if (inp._rvReqTicker === key) return;   // 同值去重（Enter 后紧接 change）
  inp._rvReqTicker = key;
  validateTickerApi(raw).then(function (res) {
    if (inp._rvReqTicker === key) inp._rvReqTicker = '';  // 结束即清，允许同 ticker 重试
    // 行已移除 / ticker 已改 → 旧响应不得覆盖新状态
    if (!tr.isConnected && tr.parentNode === null) return;
    if (String(inp.value == null ? '' : inp.value).trim().toUpperCase() !== key) return;
    clearRowValidation(tr);
    applyRowValidationToRow(tr, 'legacy', res || { raw_ticker: raw });
  }).catch(function () {
    // 请求失败：清除去重标记，允许下次 change/Enter 重试；绿色勾不伪造。
    if (inp._rvReqTicker === key) inp._rvReqTicker = '';
  });
}

function applyRowValidationClasses(apiResult) {
  // C6A-2C：legacy asset_validations 优先；否则回落 future authoritative holdings。
  const adapted = adaptAssetValidationRows(apiResult);
  clearAllRowValidation();
  if (adapted.source === 'none') return;
  const avs = adapted.rows;
  const byRaw = {};
  avs.forEach(function (a) {
    const raw = String(a.raw_ticker == null ? '' : a.raw_ticker).toUpperCase();
    if (raw) byRaw[raw] = a;
    // 次级索引：future 行 raw_ticker 可能为空，用规范化代码兜底，不影响 legacy 匹配。
    const norm = String(a.normalized_ticker == null ? '' : a.normalized_ticker).toUpperCase();
    if (norm && !byRaw[norm]) byRaw[norm] = a;
  });
  document.querySelectorAll('#inputTbody tr').forEach(function (tr) {
    const inp = tr.querySelector('.inp-ticker');
    if (!inp) return;
    const a = byRaw[String(inp.value.trim()).toUpperCase()];
    if (!a) return;
    applyRowValidationToRow(tr, adapted.source, a);
  });
  // 阶段 J1：输入行存在明确身份错误（.row-error）时自动展开组合信息并聚焦第一个错误输入
  // （通用能力；成功/失败文案重构由 J2 完成）。不触碰任何输入内容与 aria-invalid 状态。
  let hasRowError = false;
  document.querySelectorAll('#inputTbody tr.row-error .inp-ticker').forEach(function () { hasRowError = true; });
  if (hasRowError && typeof expandPortfolioInfoForError === 'function') {
    try { expandPortfolioInfoForError(); } catch (e) {}
  }
}


// ── 逐行状态反馈：成功 / 警告 / 失败三个完整职责各一个文件私有助手 ──────────────
// 仅被 applyRowValidationClasses 的逐行遍历调用；不 export、不挂 window、不改公开
// API。入参都是该状态已经就绪的既有对象（输入行 / 校验容器 / 消息节点 / 校验结果 /
// 结果来源），不建立结果协议、不缓存 DOM、不持有共享状态。

// 成功：紧凑小勾 + 可选的「查看身份」inline disclosure。
function appendValidRowFeedback(v, msg, a) {
  const hasIdentity = !!(a.name || a.exchange_label || a.exchange
    || a.native_currency || a.resolved_ticker || a.normalized_ticker || a.raw_ticker);
  if (hasIdentity) {
    const detailBtn = document.createElement('button');
    detailBtn.type = 'button';
    detailBtn.className = 'rv-detail-toggle';
    detailBtn.setAttribute('aria-expanded', 'false');
    detailBtn.textContent = RZLang.t('portfolio.validation.detail.toggle');
    const detail = document.createElement('div');
    detail.className = 'rv-detail';
    detail.hidden = true;
    // 身份详情：名称｜代码｜交易所｜币种｜价格（有则显）｜数据日期。默认折叠，不占移动端版面。
    const parts = [];
    if (a.name) parts.push(a.name);
    parts.push(a.resolved_ticker || a.normalized_ticker || a.raw_ticker);
    if (a.exchange_label || a.exchange) parts.push(a.exchange_label || a.exchange);
    if (a.native_currency) parts.push(a.native_currency);
    if (typeof a.native_price === 'number' && isFinite(a.native_price)) {
      // 原生报价货币符号（无歧义规范）：CNY 用 CN¥、JPY 用 JP¥，绝不共用单独 ¥；
      // 与 portfolio-nav.js 的 _dispMeta 同一套符号，未映射 code 保持「代码+空格」。
      const sym = ({ USD: 'US$', HKD: 'HK$', CNY: 'CN¥', JPY: 'JP¥', EUR: '€', GBP: '£' })[a.native_currency]
        || ((a.native_currency || '') + ' ');
      parts.push(sym + fmtPrice(a.native_price));
    }
    if (a.price_as_of) parts.push(a.price_as_of);
    detail.textContent = parts.join('｜');
    detailBtn.onclick = function () {
      const open = detailBtn.getAttribute('aria-expanded') === 'true';
      detailBtn.setAttribute('aria-expanded', String(!open));
      detail.hidden = open;
    };
    v.appendChild(detailBtn);
    v.appendChild(detail);
  }
  // 优化资格提示：仅在「不参与优化」时有意义（历史数据不足），有效行不打扰。
  if (a.optimization_eligibility === 'insufficient_history') {
    msg.className = 'rv-msg rv-msg-warn';
    msg.textContent = RZLang.t('portfolio.validation.prefix.warning') + RZLang.t('optimization.eligibility.insufficientHistory');
    v.appendChild(msg);
  }
}


// 警告（值被接受，仅提示）：一行紧凑文字 + 规范化确认按钮。
function appendWarningRowFeedback(v, msg, a, source) {
  // legacy 原样保留 validation_message；future 按真实 aspect status 生成文案。
  const wtext = (source === 'legacy')
    ? ((a && a.validation_message) ? a.validation_message : RZLang.t('portfolio.validation.warning.normalizedFallback'))
    : authoritativeWarningMessage(a);
  let wmsg = RZLang.t('portfolio.validation.prefix.warning') + wtext;
  if (a.optimization_eligibility === 'insufficient_history') wmsg += RZLang.t('optimization.warningSeparator') + RZLang.t('optimization.eligibility.insufficientHistory');
  msg.textContent = wmsg;
  v.appendChild(msg);
  // 规范化确认标记（warning_normalized，如 700.HK → 0700.HK）：用户明确接受后，
  // 后端才会写 identity_user_confirmed_at（系统验证时间写 identity_verified_at）。
  if (a.validation_status === 'warning_normalized') {
    const accRaw = String(a.raw_ticker || '').toUpperCase();
    const acceptedSet = (typeof window !== 'undefined')
      ? (window.__riskzoo_acceptedTickers || (window.__riskzoo_acceptedTickers = new Set()))
      : null;
    if (!acceptedSet || !acceptedSet.has(accRaw)) {
      const acc = document.createElement('button');
      acc.className = 'rv-accept';
      acc.textContent = RZLang.t('portfolio.validation.accept.prefix') + (a.normalized_ticker || a.resolved_ticker || a.raw_ticker);
      acc.onclick = function () {
        if (acceptedSet) {
          acceptedSet.add(accRaw);
          acc.textContent = RZLang.t('portfolio.validation.accept.donePrefix') + (a.normalized_ticker || a.resolved_ticker || a.raw_ticker);
          acc.disabled = true;
          if (typeof showMsg === 'function') {
            showMsg(RZLang.t('portfolio.validation.accept.toastPrefix') + (a.normalized_ticker || a.resolved_ticker || a.raw_ticker) +
                    RZLang.t('portfolio.validation.accept.toastSuffix'), 'info');
          }
        }
      };
      v.appendChild(acc);
    }
  }
}


// 失败：一至两行主体说明（统一映射）+ 确定性建议 + 恢复动作。
// 到达本函数必然是被拒绝的行（ok / warn 已在调用点各自 return），故原 `&& !ok && !warn` 恒真，条件只保留来源判定。
function appendFailedRowFeedback(tr, v, msg, a, source) {
  let failText = assetValidationFailureMessage(source, a);
  // future 行：identity_status 仍为 valid 时，币种冲突 / 汇率缺失等失败不得抹掉
  // 已确认的身份详情（阶段契约 7）。仅追加已知事实，不改变失败归因。
  if (source === 'authoritative' && a.identity_status === 'valid') {
    const idParts = [];
    if (a.name) idParts.push(a.name);
    const idTicker = a.resolved_ticker || a.normalized_ticker || a.raw_ticker;
    if (idTicker) idParts.push(idTicker);
    if (a.exchange_label || a.exchange) idParts.push(a.exchange_label || a.exchange);
    if (idParts.length > 0) failText += '（' + idParts.join('｜') + '）';
  }
  msg.textContent = RZLang.t('portfolio.validation.prefix.error') + failText;
  v.appendChild(msg);

  // 采用建议按钮（仅 .SH → .SS 等明确建议时），紧邻对应错误；点击仅写入输入框。
  if (a.suggested_ticker && a.validation_status === 'invalid_suffix') {
    const adopt = document.createElement('button');
    adopt.className = 'rv-adopt';
    adopt.textContent = RZLang.t('portfolio.validation.adopt.prefix') + a.suggested_ticker;
    adopt.onclick = function () { adoptSuggestedTicker(a.raw_ticker, a.suggested_ticker); };
    v.appendChild(adopt);
  }

  // 冷门 / 失败代码：给出可执行的下一步，而不是只丢一句错误让用户自己猜。
  // 该动作组是 legacy 恢复动作（含「删除该资产」）。future authoritative 行尚无既定
  // UX 契约，且 fx_unavailable / currency_conflict / invalid_unit_scale 不是代码问题，
  // 不得给出删除代码的建议，故暂不挂载（待 C6A-3 接线后单独定义）。
  if (source === 'legacy') {
    v.appendChild(buildRowActions(tr, a));
  }
}
