
/* ═════════════════════════════════════
   landing-ui.js — 欢迎页纯前端逻辑（经典脚本，无框架/打包）
   职责：
     1) 在 <head> 同步写入 <html data-lp>，避免登录回访态的落地页载入闪烁；
     2) 主 CTA 平滑滚动到输入区；次 CTA 激活组合分析 Tab 后滚动；
     3) 紧凑欢迎条的「展开介绍 / 收起介绍」切换（折叠偏好存 localStorage，非敏感 UI 偏好）；
     4) 渲染 Hero 有效前沿 SVG（几何来自 rz-hero-frontier.js），零接口调用、零游客额度。
        游客 8 只 ETF 示例预填由 app-bootstrap.js 的 renderLandingExample 负责，不在本文件。
   不修改登录/GuestQuota/持久化/后端任何逻辑；仅暴露 LP_setReturning / LP_setGuest
   供 index.html 既有 onAuthStateChanged 钩子调用。
   ═══════════════════════════════════ */

// ═════════════════════════════════════
// Landing Hero 私有块作用域（B12-2/B12-3 结构治理）：
// 原匿名 IIFE 与 renderHeroOptimizationVisual 各自超过 Code Health 250 行 critical
// 阈值。按真实依赖把纯 SVG helper、几何装配与页面状态/示例 helper 提升到本文件
// 私有块，并将 renderHeroOptimizationVisual 进一步拆分为职责明确的私有子函数。
// 几何（散点云 / 上下双支 / CAL / 关键组合 / 外围锚点 / 坐标轴规格）由
// js/rz-hero-frontier.js 单一提供，本文件只负责装配与动画。
// 全部使用块级 const 绑定（const 函数表达式）：
//   - Code Health 解析器真实识别并计量每个函数（避免箭头函数扫描盲区）；
//   - 不暴露到 window（规避 classic script 块级 function 声明的 Annex B 全局提升语义）；
//   - 每个函数低于 100 行；
//   - window 公开接口仍仅为 LP_setReturning / LP_setGuest。
// ═════════════════════════════════════
{
  // ── Landing Hero 常量 ──
  // 几何模型在最终展示坐标直接生成（无 rotate(-90)/scale 变换）；
  // 所有点位、边界路径、标记、标签与坐标轴规格均来自 rz-hero-frontier.js。
  const NS = 'http://www.w3.org/2000/svg';

  // prefers-reduced-motion 探针：renderHeroOptimizationVisual 与 CTA 平滑滚动共用
  let reduceMotion = false;
  try {
    reduceMotion = window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (e) {}

  // 最小翻译守卫（L5-A）：复用 i18n-core 的 RZLang.t；RZLang 不可用时（测试 shim / 无语言核心环境）
  // 回退中文。不复制字典、不维护语言状态、不新增 render handler。key 为 null 时直接返回中文（QQQ/GLD/TLT）。
  const L = function L(key, chineseFallback) {
    if (key == null) return chineseFallback;
    if (typeof RZLang !== 'undefined' && typeof RZLang.t === 'function') {
      var v = RZLang.t(key);
      if (typeof v === 'string' && v.length) return v;
    }
    return chineseFallback;
  };

  // ── 纯 SVG helper（块级私有 const 函数表达式）──
  const triPath = function triPath(cx, cy, size) {
    var h = size * 0.9;
    return 'M' + cx + ' ' + (cy - h) + ' L' + (cx - size) + ' ' + (cy + h * 0.7)
      + ' L' + (cx + size) + ' ' + (cy + h * 0.7) + ' Z';
  };
  const triangle = function triangle(cx, cy, size, fill) {
    var p = document.createElementNS(NS, 'path');
    p.setAttribute('d', triPath(cx, cy, size));
    p.setAttribute('fill', fill);
    return p;
  };
  const diamond = function diamond(cx, cy, size, fill) {
    var s = size * 0.95;
    var p = document.createElementNS(NS, 'path');
    p.setAttribute('d', 'M' + cx + ' ' + (cy - s) + ' L' + (cx + s) + ' ' + cy
      + ' L' + cx + ' ' + (cy + s) + ' L' + (cx - s) + ' ' + cy + ' Z');
    p.setAttribute('fill', fill);
    return p;
  };

  // ── 页面状态 / 示例 helper（自原初始化 IIFE 提升，保持私有；行为逐字不变）──
  const currentState = function currentState() {
    return document.documentElement.getAttribute('data-lp'); // null | 'return' | 'expanded'
  };

  const setState = function setState(state) {
    if (state) document.documentElement.setAttribute('data-lp', state);
    else document.documentElement.removeAttribute('data-lp');
    syncExpandBtn();
  };

  // 同步紧凑欢迎条按钮文案 / aria
  const syncExpandBtn = function syncExpandBtn() {
    var btn = document.getElementById('lpExpandBtn');
    if (!btn) return;
    var expanded = currentState() === 'expanded';
    var key = expanded ? 'landing.welcome.expandHide' : 'landing.welcome.expandShow';
    var zh = expanded ? '收起介绍' : '展开介绍';
    btn.setAttribute('data-i18n', key);
    btn.textContent = L(key, zh);
    btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  };

  // ── Landing Hero SVG 构建子函数（几何全部来自 rz-hero-frontier.js）──
  // 散点云：弯曲楔形（左窄→中段最厚→右上逐渐收窄），上缘贴有效前沿、下缘自然稀疏；
  // 点位 / 半径 / 颜色 / 透明度由同一几何模型产出（页面与指标审计共用）。
  const buildLandingHeroScatter = function buildLandingHeroScatter(gCloud, model) {
    model.points.forEach(function (p) {
      var c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', p.x.toFixed(1));
      c.setAttribute('cy', p.y.toFixed(1));
      c.setAttribute('r', p.r.toFixed(2));
      c.setAttribute('fill', p.fill);
      // 可读性小幅提亮（仅渲染呈现，不改几何模型 / 数量 / 颜色）
      c.setAttribute('opacity', Math.min(1, p.opacity + 0.06).toFixed(3));
      gCloud.appendChild(c);
    });
  };

  // 坐标轴：克制、低透明度；x=波动率，y=预期收益率（文案走 data-i18n，见 axisText 的 key 参数）；
  // 手机端由模型给出更少刻度并隐藏轴标题；轴不参与布局（全部画在既有 SVG 内）。不显示 Rf/3%。
  const buildLandingHeroAxes = function buildLandingHeroAxes(model) {
    var g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'lp-hero-axes');
    var a = model.axes;
    var axisLine = function (x1, y1, x2, y2) {
      var l = document.createElementNS(NS, 'line');
      l.setAttribute('x1', x1); l.setAttribute('y1', y1);
      l.setAttribute('x2', x2); l.setAttribute('y2', y2);
      l.setAttribute('stroke', 'rgba(241,239,233,0.24)');
      l.setAttribute('stroke-width', '0.7');
      g.appendChild(l);
    };
    axisLine(a.x0, a.y0, a.x1, a.y0);
    axisLine(a.x0, a.y0, a.x0, a.y1);
    var tickMark = function (x, y, horizontal) {
      var t = document.createElementNS(NS, 'line');
      t.setAttribute('x1', x); t.setAttribute('y1', y);
      t.setAttribute('x2', horizontal ? x : x - 2.4);
      t.setAttribute('y2', horizontal ? y + 2.4 : y);
      t.setAttribute('stroke', 'rgba(241,239,233,0.34)');
      t.setAttribute('stroke-width', '0.7');
      g.appendChild(t);
    };
    // 轴标题：文字来自现有 i18n 字典（data-i18n 由 i18n-core 的同一套 applyLanguageToDocument
    // 就地刷新，不重建节点、不改几何）；刻度是纯数值，不参与翻译。
    var axisText = function (text, x, y, anchor, key) {
      var t = document.createElementNS(NS, 'text');
      t.setAttribute('x', x); t.setAttribute('y', y);
      t.setAttribute('text-anchor', anchor || 'middle');
      t.setAttribute('class', 'lp-hero-axis-label');
      t.style.fill = 'rgba(241,239,233,0.5)';
      t.style.fontSize = '7.5px';
      if (key) {
        t.setAttribute('data-i18n', key);
        t.textContent = L(key, text);
      } else {
        t.textContent = text;
      }
      g.appendChild(t);
    };
    a.ticksX.forEach(function (t) { tickMark(t.x, a.y0, true); axisText(t.label, t.x, a.y0 + 8.5, 'middle'); });
    a.ticksY.forEach(function (t) { tickMark(a.x0, t.y, false); axisText(t.label, a.x0 - 4, t.y + 2.4, 'end'); });
    if (a.titleX) axisText(a.titleX.text, a.titleX.x, a.titleX.y, a.titleX.anchor, 'landing.chart.axisVolatility');
    if (a.titleY) axisText(a.titleY.text, a.titleY.x, a.titleY.y, a.titleY.anchor, 'landing.chart.axisReturn');
    return g;
  };

  // 边界：CAL 淡线 → 下侧低效边界 → 上侧有效前沿。
  // 上下两支由 rz-hero-frontier.js 的预定义 Bezier 控制点给出（不依赖随机样本）。
  // 金色虚线视觉语言逐字保持现网；CAL 只画绘图区内可见段且不显示隐藏 Rf 起点。
  const buildLandingHeroFrontier = function buildLandingHeroFrontier(model) {
    var gFront = document.createElementNS(NS, 'g');
    gFront.setAttribute('class', 'lp-anim-frontier');
    var paths = [];
    var mkPath = function (d, width, dash, opacity, cls) {
      var p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', '#D8C28E');
      p.setAttribute('stroke-width', String(width));
      if (dash) p.setAttribute('stroke-dasharray', dash);
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('opacity', String(opacity));
      if (cls) p.setAttribute('class', cls);
      gFront.appendChild(p);
      paths.push(p);
      return p;
    };
    mkPath(model.calPath, 0.7, null, 0.18, 'lp-frontier-cal');
    mkPath(model.lowerPath, 1.5, '7 4 2 4', 0.50, 'lp-frontier-lower');
    mkPath(model.upperPath, 2.4, '9 5 2 5', 0.92, null);
    return { gFront: gFront, paths: paths };
  };

  // 关键标记：坐标由 rz-hero-frontier.js 给出（最小波动=前沿起点；最大夏普=前沿中段；
  // 当前组合=可行域内部），符号样式逐字保持现网。
  const buildLandingHeroMarkers = function buildLandingHeroMarkers(model) {
    var gMarkers = document.createElementNS(NS, 'g');
    gMarkers.setAttribute('class', 'lp-anim-marker');

    gMarkers.appendChild(triangle(model.minVol.x, model.minVol.y, 7, '#7FA6A0'));

    var shGlow = document.createElementNS(NS, 'circle');
    shGlow.setAttribute('cx', model.maxSharpe.x); shGlow.setAttribute('cy', model.maxSharpe.y);
    shGlow.setAttribute('r', '11'); shGlow.setAttribute('fill', '#C8A25E');
    shGlow.setAttribute('opacity', '0.16');
    gMarkers.appendChild(shGlow);
    gMarkers.appendChild(diamond(model.maxSharpe.x, model.maxSharpe.y, 8, '#C8A25E'));

    var ring = document.createElementNS(NS, 'circle');
    ring.setAttribute('cx', model.current.x); ring.setAttribute('cy', model.current.y);
    ring.setAttribute('r', '7'); ring.setAttribute('fill', 'none');
    ring.setAttribute('stroke', '#F1EFE9'); ring.setAttribute('stroke-width', '1.6');
    ring.setAttribute('opacity', '0.85');
    gMarkers.appendChild(ring);
    var cdot = document.createElementNS(NS, 'circle');
    cdot.setAttribute('cx', model.current.x); cdot.setAttribute('cy', model.current.y);
    cdot.setAttribute('r', '2.2'); cdot.setAttribute('fill', '#F1EFE9'); cdot.setAttribute('opacity', '0.9');
    gMarkers.appendChild(cdot);

    return gMarkers;
  };

  // 外围资产点（QQQ/GLD/TLT）：坐标由 rz-hero-frontier.js 给出，普通正圆绘制
  const buildLandingHeroOuterAssets = function buildLandingHeroOuterAssets(model) {
    var gOuter = document.createElementNS(NS, 'g');
    gOuter.setAttribute('class', 'lp-anim-outer');
    ['QQQ', 'GLD', 'TLT'].forEach(function (t) {
      var a = model.anchors[t];
      var oc = document.createElementNS(NS, 'circle');
      oc.setAttribute('cx', a.x.toFixed(1));
      oc.setAttribute('cy', a.y.toFixed(1));
      oc.setAttribute('r', String(a.r));
      oc.setAttribute('fill', '#5E87B8');
      oc.setAttribute('opacity', '0.82');
      gOuter.appendChild(oc);
    });
    return gOuter;
  };

  // 文字标签：水平渲染（不随图形变换），规格由 rz-hero-frontier.js 给出
  const buildLandingHeroLabels = function buildLandingHeroLabels(gLabels, model) {
    model.labels.forEach(function (spec) {
      var t = document.createElementNS(NS, 'text');
      t.setAttribute('x', spec.x.toFixed(1));
      t.setAttribute('y', spec.y.toFixed(1));
      t.setAttribute('text-anchor', spec.anchor);
      t.setAttribute('class', 'lp-opt-outer-label' + (spec.extra ? ' ' + spec.extra : ''));
      t.style.fill = spec.fill;
      if (spec.key && !spec.twoLine) t.setAttribute('data-i18n', spec.key);
      var text = L(spec.key, spec.zh);
      if (spec.twoLine) {
        // 两行标签：每行一个 tspan，行文案各自带 data-i18n（key + 'Line1' / 'Line2'），
        // 由既有 applyLanguageToDocument() 就地刷新 textContent；不新增语言状态 / 监听器、
        // 不重建 SVG。折行位置（x 与 dy -7 / 8）逐字保持，几何不变。
        ['Line1', 'Line2'].forEach(function (suffix, i) {
          var ts = document.createElementNS(NS, 'tspan');
          ts.setAttribute('x', spec.x.toFixed(1));
          ts.setAttribute('dy', i === 0 ? '-7' : '8');
          if (spec.key) ts.setAttribute('data-i18n', spec.key + suffix);
          ts.textContent = L(spec.key ? spec.key + suffix : null, i === 0 ? spec.zh : '');
          t.appendChild(ts);
        });
      } else {
        t.textContent = text;
      }
      gLabels.appendChild(t);
    });
  };

  // 入场动画：reduced-motion 直接显示最终态；否则按固定时序逐条绘制路径
  const scheduleLandingHeroAnimation = function scheduleLandingHeroAnimation(svg, paths) {
    var list = (paths || []).filter(function (p) { return !!p; });
    if (reduceMotion) {
      svg.classList.add('lp-opt-ready', 'lp-opt-markers', 'lp-opt-outer');
      list.forEach(function (p) {
        p.style.strokeDasharray = p.getAttribute('stroke-dasharray') || 'none';
        p.style.strokeDashoffset = '0';
      });
      return;
    }

    // 逐条描边绘制（stroke-dashoffset）：下支 → 上支，起点错开 140ms
    list.forEach(function (path, idx) {
      var dash = path.getAttribute('stroke-dasharray') || 'none';
      var len = 0;
      try { len = path.getTotalLength(); } catch (e) { len = 0; }
      if (len > 0 && typeof path.animate === 'function') {
        path.style.strokeDasharray = len;
        path.style.strokeDashoffset = len;
        var anim = path.animate(
          [{ strokeDashoffset: len }, { strokeDashoffset: 0 }],
          { duration: 620, delay: idx * 140, easing: 'ease', fill: 'forwards' }
        );
        var finishFrontier = function () {
          path.style.strokeDasharray = dash;
          path.style.strokeDashoffset = '0';
        };
        if (anim.finished && typeof anim.finished.then === 'function') {
          anim.finished.then(finishFrontier, finishFrontier);
        } else {
          setTimeout(finishFrontier, 640 + idx * 140);
        }
      }
    });

    // 散点渐显并轻微上移 → 前沿绘制后 → 关键标记 → 外围资产点
    requestAnimationFrame(function () { svg.classList.add('lp-opt-ready'); });
    setTimeout(function () { svg.classList.add('lp-opt-markers'); }, 720);
    setTimeout(function () { svg.classList.add('lp-opt-outer'); }, 1020);
  };

  // ── Hero 右侧组合优化视觉图（示意图，固定种子，零接口、零游客额度） ──
  // 几何统一来自 rz-hero-frontier.js（页面渲染与合同测试同一套模型），
  // 直接在最终展示坐标出图（无旋转/缩放变换）；不宣称实时市场计算结果。
  const renderHeroOptimizationVisual = function renderHeroOptimizationVisual() {
    var svg = document.getElementById('lpHeroFrontier');
    if (!svg || typeof document.createElementNS !== 'function') return;
    if (typeof RZHeroFrontier === 'undefined' || typeof RZHeroFrontier.build !== 'function') return;

    var mobile = false;
    try {
      mobile = !!(window.matchMedia && window.matchMedia('(max-width: 560px)').matches);
    } catch (e) {}
    var model = RZHeroFrontier.build('dense', { mobile: mobile });

    var frag = document.createDocumentFragment();

    var gAxes = buildLandingHeroAxes(model);

    var gCloud = document.createElementNS(NS, 'g');
    gCloud.setAttribute('class', 'lp-anim-scatter');
    buildLandingHeroScatter(gCloud, model);

    var front = buildLandingHeroFrontier(model);

    var gMarkers = buildLandingHeroMarkers(model);

    var gOuter = buildLandingHeroOuterAssets(model);

    var gLabels = document.createElementNS(NS, 'g');
    buildLandingHeroLabels(gLabels, model);

    // 一次性批量追加：坐标轴 → 前沿/下支/CAL → 散点云 → 关键标记 → 外围锚点 → 水平标签
    svg.setAttribute('viewBox', '106 31 401 336');
    frag.appendChild(gAxes);
    frag.appendChild(front.gFront);
    frag.appendChild(gCloud);
    frag.appendChild(gMarkers);
    frag.appendChild(gOuter);
    frag.appendChild(gLabels);
    svg.appendChild(frag);

    scheduleLandingHeroAnimation(svg, front.paths);
  };

  // ── 非敏感 UI 偏好原语 + CTA 装配（自初始化 IIFE 提升：仍私有、行为与求值顺序逐字不变）──
  // 键不含 UID / 持仓 / token；隐私模式 localStorage 可能抛错，故读写一律吞异常。
  const KEY_RETURNING = 'lpReturning'; // '1' = 登录回访用户偏好紧凑欢迎条
  const KEY_EXPANDED = 'lpExpanded';   // '1' = 该回访用户已展开介绍

  const safeGet = function safeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const safeSet = function safeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} };
  const safeDel = function safeDel(k) { try { localStorage.removeItem(k); } catch (e) {} };

  // ── CTA 平滑滚动 ──
  const wireCtas = function wireCtas() {
    var ctas = document.querySelectorAll('[data-lp-target]');
    for (var i = 0; i < ctas.length; i++) {
      ctas[i].addEventListener('click', function (e) {
        var id = this.getAttribute('data-lp-target');
        if (!id) return;
        var target = document.getElementById(id);
        if (!target) return;
        // 阶段 2A：若目标（组合信息）位于默认隐藏的 Tab 内，先激活该 Tab 再滚动。
        if (id === 'inputSection' && typeof window.activatePortfolioTab === 'function') {
          window.activatePortfolioTab('info');
        }
        if (id === 'panel-analysis' && typeof window.activatePortfolioTab === 'function') {
          window.activatePortfolioTab('analysis');
        }
        target.scrollIntoView({
          behavior: reduceMotion ? 'auto' : 'smooth',
          block: 'start',
        });
        try { target.setAttribute('tabindex', '-1'); target.focus({ preventScroll: true }); } catch (err) {}
      });
    }
  };

  // ── 页面主初始化（原匿名 IIFE 保留职责）──
  (function () {
    'use strict';

    // ── 1) 同步设置 data-lp（head 阶段执行，body 尚未绘制 → 无闪烁） ──
    function applyInitialState() {
      var root = document.documentElement;
      if (safeGet(KEY_RETURNING) === '1') {
        root.setAttribute('data-lp', safeGet(KEY_EXPANDED) === '1' ? 'expanded' : 'return');
      }
      // 无属性 = 完整 landing（游客/首访默认），不写入任何属性
    }
    applyInitialState();

    // ── 2) 展开 / 收起切换 ──
    function wireExpand() {
      var btn = document.getElementById('lpExpandBtn');
      if (!btn) return;
      btn.addEventListener('click', function () {
        if (currentState() === 'expanded') {
          setState('return');
          safeDel(KEY_EXPANDED);
        } else {
          setState('expanded');
          safeSet(KEY_EXPANDED, '1');
        }
      });
      syncExpandBtn();
    }

    // ── 供 index.html 既有 onAuthStateChanged 调用（不改动登录/额度逻辑） ──
    window.LP_setReturning = function () {
      safeSet(KEY_RETURNING, '1');
      setState(safeGet(KEY_EXPANDED) === '1' ? 'expanded' : 'return');
    };
    window.LP_setGuest = function () {
      safeDel(KEY_RETURNING);
      safeDel(KEY_EXPANDED);
      setState(null); // 回到完整 landing
    };

    // ── DOM 就绪后装配 ──
    function init() {
      wireCtas();
      wireExpand();
      renderHeroOptimizationVisual();
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  })();
}
