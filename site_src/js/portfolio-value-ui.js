// public/js/portfolio-value-ui.js — Portfolio Value 卡片 UI（B9-2 自 index.html 主内联脚本物理迁移）。
//
// 职责（仅总市值卡片、身份状态与时间显示）：
//   - window.__mvPortfolioMeta 原始赋值（optimization-results-ui / portfolio.js 读写该对象）；
//   - setTotalValueCard（金额 / 状态文案）；
//   - IDENTITY_WARN_STATUSES / identityStatusKind（asset-validation-ui 调用）。
//
// classic 全局脚本：与主内联脚本同一全局词法环境。window.__mvPortfolioMeta 保持
// window 属性赋值形式（不改为 var/let/const 声明），供各职责文件以 window 引用
// 读写。不引入模块机制或严格模式，无加载期网络 / Firebase 副作用。

// ── 总市值卡片：唯一状态入口（杜绝「股数合计」误显示为总市值）──
// 状态：empty(—) / loading(计算中…) / value(完整估值成功) /
//       subtotal(部分资产估值小计) / unavailable(暂不可用)
window.__mvPortfolioMeta = { completeness: null, valuedCount: 0, totalCount: 0, valuationStatus: null };

// ── 当前总额卡片状态源（C6A 消费者统一：#sumTotal 唯一数据来源）──
// kind 语义：
//   'snapshot' : 当前总额 = 规范化 CurrentValuationSnapshot 的 USD 权威值（totalUsd）。
//                live complete DTO / GET restore publication / legacy fallback 三路统一写入。
//   'none'     : 无任何当前估值（含 empty 清除后）→ 显示 '—'。
//                不得用 historical NAV 末点、optimization result 或请求回显冒充当前估值。
// historical NAV 不写入本状态源（NAV 域独立，仅驱动 NAV 图表）。
window.__mvTotalCardSource = { kind: 'none', totalUsd: null, completeness: null, valuedCount: 0, totalCount: 0 };

// 从「currentValuation 形状」对象建立卡片状态（restore 链入口）。
// totalUsd 优先取适配器映射的 total_usd（new Snapshot 权威值）；
// legacy fallback 对象无该字段 → 由 valued rows 的 market_value_usd 求和（只读派生，与
// treemap-state 的 valued rows 同一口径），不重算价格 / FX。
function setCurrentValuationCardFromValuation(cv) {
  if (!cv || typeof cv !== 'object') {
    setCurrentValuationCard('none');
    return;
  }
  let totalUsd = (typeof cv.total_usd === 'number' && isFinite(cv.total_usd)) ? cv.total_usd : null;
  if (totalUsd == null) {
    let sum = 0, any = false;
    const rows = Array.isArray(cv.rows) ? cv.rows : [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r && typeof r.market_value_usd === 'number' && isFinite(r.market_value_usd) && r.market_value_usd >= 0) {
        sum += r.market_value_usd; any = true;
      }
    }
    totalUsd = any ? sum : null;
  }
  if (totalUsd == null) { setCurrentValuationCard('none'); return; }
  setCurrentValuationCard('snapshot', {
    totalUsd: totalUsd,
    completeness: (cv.completeness != null) ? cv.completeness : null,
    valuedCount: (cv.valuedCount != null) ? cv.valuedCount : null,
    totalCount: (cv.total_count != null) ? cv.total_count : null,
    stale: cv.stale === true,
  });
}

// 唯一受控写入入口：更新状态源并立即按当前币种上下文渲染。
// kind 仅接受 'snapshot'；任何其他值（'none' / 'empty' 等）一律落入清除分支
// （kind:'none' → 卡片 '—'）。不设 'empty' 专有 kind：empty 成功与「无当前估值」
// 在卡片层面语义相同。
function setCurrentValuationCard(kind, opts) {
  opts = opts || {};
  if (kind === 'snapshot') {
    window.__mvTotalCardSource = {
      kind: 'snapshot',
      totalUsd: (typeof opts.totalUsd === 'number' && isFinite(opts.totalUsd)) ? opts.totalUsd : null,
      completeness: opts.completeness != null ? opts.completeness : null,
      valuedCount: opts.valuedCount != null ? opts.valuedCount : null,
      totalCount: opts.totalCount != null ? opts.totalCount : null,
      stale: opts.stale === true,
    };
  } else {
    window.__mvTotalCardSource = { kind: 'none', totalUsd: null, completeness: null, valuedCount: 0, totalCount: 0, stale: false };
  }
  renderTotalValueCardFromSource();
}

// 无歧义符号 → 明确 ISO 币种代码（与 portfolio-nav.js::_dispMeta 的 label 逐项一致）。
// FX 降级时 fxArgs.currency 本身已是 'US$'，映射得到 USD，不误标 HKD/CNY。
function compactCurrencyCode(symbol) {
  if (symbol === 'US$') return 'USD';
  if (symbol === 'CN¥') return 'CNY';
  if (symbol === 'HK$') return 'HKD';
  return (typeof symbol === 'string' && symbol) ? symbol : '';
}

// 按状态源 + 当前币种上下文重绘 #sumTotal（live 更新与币种切换共用同一渲染路径）。
// FX 不可用 → fxAwareNavTotalArgs 明确降级 USD（数值与符号均为 US$），不错标。
function renderTotalValueCardFromSource() {
  const s = window.__mvTotalCardSource;
  const el = document.getElementById('sumTotal');
  if (!el) return;
  if (!s || s.kind !== 'snapshot' || s.totalUsd == null) {
    el.textContent = '—';
    el.removeAttribute('title');
    el.removeAttribute('aria-label');
    return;
  }
  const fxArgs = (typeof fxAwareNavTotalArgs === 'function')
    ? fxAwareNavTotalArgs(s.totalUsd)
    : { total: s.totalUsd, currency: 'US$' };
  const isSubtotal = s.completeness === 'partial';
  // 本卡所有有效金额状态统一用 ISO 代码（不把 HKD/USD 都显示为 $）。
  // 映射只在 compactCurrencyCode 维护一处；共享 fmtNum 仍负责完整数值（其他金额区域口径不变）。
  // exact 供小金额可见文字与 title / aria-label 共用，保证一张卡内口径一致。
  const iso = compactCurrencyCode(fxArgs.currency);
  const exact = iso + ' ' + fmtNum(fxArgs.total);
  const compact = (typeof fmtCompactTotal === 'function')
    ? fmtCompactTotal(fxArgs.total, iso) : null;
  if (compact != null) {
    el.textContent = compact;
    el.title = exact;
    el.setAttribute('aria-label', exact);
  } else {
    el.textContent = exact;
    // 小金额 / 状态重置时同步清理旧属性，不残留上一次大额的完整值。
    el.removeAttribute('title');
    el.removeAttribute('aria-label');
  }
  const note = document.getElementById('sumNote');
  if (isSubtotal && note) {
    const vc = (s.valuedCount != null) ? s.valuedCount : 0;
    const tc = (s.totalCount != null) ? s.totalCount : 0;
    note.textContent = RZLang.t('portfolio.valuation.subtotal.prefix') + vc + '/' + tc + RZLang.t('portfolio.valuation.subtotal.suffix');
  }
}

// 币种上下文变化（/fx 到达、display currency 切换）后重绘；不改变状态源。
function repaintTotalValueCard() {
  renderTotalValueCardFromSource();
}

// 只读谓词：卡片当前是否持有可展示的 Snapshot total（业务文案分支用，
// 判断「页面仍显示上次成功估值」是否成立）。不修改任何状态。
function hasCurrentValuationSnapshotDisplay() {
  const s = window.__mvTotalCardSource;
  return !!(s && s.kind === 'snapshot' && typeof s.totalUsd === 'number' && isFinite(s.totalUsd));
}

function setTotalValueCard(state, opts) {
  opts = opts || {};
  const el = document.getElementById('sumTotal');
  const note = document.getElementById('sumNote');
  if (!el) return;
  if (note) note.textContent = '';
  if (state === 'empty') {
    el.textContent = '—';
    // empty 成功（持仓已清空并清除估值）→ 当前估值已清除，dirty 复位、不继续显示旧估值提示。
    // 不覆盖 partial / all-unvalued（二者走 'unavailable'，不进此分支）；货币切换仅用 'value' 重绘，不误清。
    if (typeof resetHoldingsClientDirty === 'function') resetHoldingsClientDirty();
  } else if (state === 'loading') {
    el.textContent = RZLang.t('portfolio.valuation.loading');
  } else if (state === 'unavailable') {
    el.textContent = RZLang.t('portfolio.valuation.unavailable');
  } else if (state === 'value' || state === 'subtotal') {
    const sym = opts.currency || '';
    const v = (typeof opts.total === 'number' && isFinite(opts.total)) ? opts.total : 0;
    el.textContent = sym + fmtNum(v);
    if (state === 'subtotal' && note) {
      const vc = (opts.valued != null) ? opts.valued : 0;
      const tc = (opts.totalCount != null) ? opts.totalCount : 0;
      note.textContent = RZLang.t('portfolio.valuation.subtotal.prefix') + vc + '/' + tc + RZLang.t('portfolio.valuation.subtotal.suffix');
    }
  }
}

// 「警告」= 值被接受，只是提示；「错误」= 值被拒绝，未计入总市值。
// 汇总面板与输入行高亮必须共用这一张表，否则同一行会出现「汇总里红叉、输入框黄边」
// 的自相矛盾——用户无法判断这笔资产到底算没算进去。
const IDENTITY_WARN_STATUSES = { warning_normalized: 1, insufficient_history: 1 };

function identityStatusKind(status) {
  if (status === 'valid') return 'valid';
  return IDENTITY_WARN_STATUSES[status] ? 'warning' : 'error';
}
