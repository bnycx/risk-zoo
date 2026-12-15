/* ═══════════════════════════════════════════════════════════════════════════
   rz-hero-frontier.js — Risk Zoo 首页 Hero 有效前沿几何模型
   ═══════════════════════════════════════════════════════════════════════════
   用途：为 #lpHeroFrontier 生成「候选组合散点云 + 上/下双支边界 + CAL +
   关键组合 + 外围锚点 + 坐标轴规格」。本文件是页面渲染与合同测试共用的
   唯一几何来源（浏览器 classic script 挂 window.RZHeroFrontier；Node 侧
   module.exports）。

   模型要点：
   1) 边界先行：在风险收益坐标（x=波动率 0–30%，y=预期收益率 0–20%）中
      预定义两条三次 Bezier（每支 4 个控制点，共 8 个数对）：
        upper：GMV → 右上端（长支，初段陡、中后段渐平）
        lower：GMV → 自身上凸最低点（短支，画到最低点即止）
      两支的 P1 与 P0 同 vol、柄长相等 ⇒ GMV 处共同竖直切线（G1 + C1），
      不存在楔形尖角。曲线与随机样本完全无关（改 seed 曲线不动）。
   2) 散点由边界约束生成：取风险位置 vol → 取该处 upper(vol)/lowGen(vol) →
      在两者之间按幂律 u = rand^κ 偏向 upper 生成收益位置，并保留内边距。
      任何散点天然在线内，不存在「先生成再裁剪」。
   3) 下支只绘制到 t*（dy/dt 首次变号处）——该点即该支最低收益点，切线
      水平、段内单调、无回勾；t* 之后的回升段既不绘制也不参与边界约束。
   4) 最大夏普由隐藏无风险利率 Rf=3%（σ=0）在上支上参数搜索得到；CAL 自
      隐藏锚点经切点，只保留绘图区内可见段。Rf 点与 3% 数值均不渲染。
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';
// 块级私有作用域：所有几何常量/函数都留在本块内（不回写全局），仅导出 RZHeroFrontier。
{

  var VIEW = { x0: 106, y0: 31, w: 401, h: 336 };
  var SEED = 0x9E3779B9;

  // 风险—收益映射（真实几何；坐标轴、散点、标记共用）
  var AXIS = {
    x0: 150, x1: 490,   // vol 0% → x0；vol 30% → x1
    yb: 360, yt: 76,    // ret 0% → yb；ret 20% → yt
    volMax: 30, retMax: 20,
    rfPct: 3.0          // 隐藏无风险利率（%）：不渲染点、不显示标签
  };
  function xOfVol(v) { return AXIS.x0 + v / AXIS.volMax * (AXIS.x1 - AXIS.x0); }
  function yOfRet(r) { return AXIS.yb - r / AXIS.retMax * (AXIS.yb - AXIS.yt); }
  function volOf(x) { return (x - AXIS.x0) / (AXIS.x1 - AXIS.x0) * AXIS.volMax; }
  function retOf(y) { return (AXIS.yb - y) / (AXIS.yb - AXIS.yt) * AXIS.retMax; }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  // 现有散点颜色体系（深蓝 → 青绿 → 暖金）
  var PALETTE = ['#244A68', '#326B82', '#3B8792', '#59A6A0', '#94BFA5', '#C8A25E', '#E3CD91'];

  // ── 边界控制点（风险收益空间，单位：vol%、ret%）──
  // 上、下支各一条三次 Bezier。P1 与 P0 同 vol ⇒ 两支在 GMV 处切线均为竖直，
  // 且两侧控制柄等长 4.60（ret%）⇒ 沿边界绕行时入射/出射一阶导数相同（G1 + C1）。
  // upper：GMV(2.2,3.45) → 竖直上切 → (20.0,18.30) → 末端(28.8,19.55)
  var UPPER_PTS = [[2.2, 3.45], [2.2, 8.05], [20.0, 18.30], [28.8, 19.55]];
  // lower：同一 GMV → 竖直下切 → P2/P3 只用于把「曲线自身最低点」推到 (≈8.5,0.65)；
  // 实际绘制到最低点即止（切线水平、无回勾），不画 P2/P3 之后的上勾段。
  var LOWER_PTS = [[2.2, 3.45], [2.2, -1.15], [14.0, 1.40], [18.0, 1.00]];

  // 三次 Bezier（标量参数）
  function bezPoint(P, t) {
    var mt = 1 - t;
    var a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t;
    return [a * P[0][0] + b * P[1][0] + c * P[2][0] + d * P[3][0],
            a * P[0][1] + b * P[1][1] + c * P[2][1] + d * P[3][1]];
  }
  function bezDeriv(P, t) {
    var mt = 1 - t;
    var a = 3 * mt * mt, b = 6 * mt * t, c = 3 * t * t;
    return [a * (P[1][0] - P[0][0]) + b * (P[2][0] - P[1][0]) + c * (P[3][0] - P[2][0]),
            a * (P[1][1] - P[0][1]) + b * (P[2][1] - P[1][1]) + c * (P[3][1] - P[2][1])];
  }

  // 采样表：x 单调 ⇒ 二分反解 upper(vol) / lower(vol)
  function makeBranch(P, n) {
    n = n || 512;
    var xs = new Array(n + 1), ys = new Array(n + 1), ts = new Array(n + 1), i;
    for (i = 0; i <= n; i++) {
      var t = i / n, p = bezPoint(P, t);
      xs[i] = p[0]; ys[i] = p[1]; ts[i] = t;
    }
    return { P: P, xs: xs, ys: ys, ts: ts };
  }
  function branchAt(br, v) {
    var xs = br.xs, ys = br.ys, n = xs.length - 1;
    if (v <= xs[0]) return ys[0];
    if (v >= xs[n]) return ys[n];
    var lo = 0, hi = n;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (xs[mid] <= v) lo = mid; else hi = mid; }
    var f = (v - xs[lo]) / (xs[hi] - xs[lo] || 1);
    return ys[lo] + (ys[hi] - ys[lo]) * f;
  }
  var UPPER_BR = makeBranch(UPPER_PTS, 600);
  var LOWER_BR = makeBranch(LOWER_PTS, 400);
  var VOL_GMV = UPPER_PTS[0][0], VOL_END = UPPER_PTS[3][0];

  // 下支终点 = 该支自身的最低收益点（dy/dt 首次变号处）：此处切线天然水平
  function firstMinT(P) {
    var f = function (t) {
      var mt = 1 - t;
      return 3 * ((P[1][1] - P[0][1]) * mt * mt + 2 * (P[2][1] - P[1][1]) * mt * t + (P[3][1] - P[2][1]) * t * t);
    };
    var i, lo, hi, mid;
    for (i = 1; i < 2000; i++) {
      var t = i / 2000;
      if (f(t) >= 0 && f((i - 1) / 2000) < 0) {
        lo = (i - 1) / 2000; hi = t;
        for (var k = 0; k < 60; k++) { mid = (lo + hi) / 2; if (f(mid) < 0) lo = mid; else hi = mid; }
        return (lo + hi) / 2;
      }
    }
    return 1;
  }
  var LOWER_T_END = firstMinT(LOWER_PTS);
  var LOWER_END_PT = bezPoint(LOWER_PTS, LOWER_T_END);
  var VOL_LOW_END = LOWER_END_PT[0], RET_LOW_END = LOWER_END_PT[1];

  // 生成用下边界（vol > 下支末端时）：自最低点平滑抬升，单调收窄，不绘制。
  function lowGenAt(v) {
    if (v <= VOL_LOW_END) return branchAt(LOWER_BR, v);
    var base = RET_LOW_END;
    var s = (v - VOL_LOW_END) / (VOL_END - VOL_LOW_END);
    var up = branchAt(UPPER_BR, v);
    // 指数 < 1：终点右侧立刻抬离最低点 ⇒ 终点右侧不出现同级低收益散点
    return base + (up - base) * Math.pow(clamp(s, 0, 1), 0.70);
  }

  // 路径：按参数均匀采样（Bezier ⇒ 一阶/二阶连续，无折线感）
  function branchPath(P, n, tEnd) {
    var d = '', i, p, tMax = (tEnd === undefined ? 1 : tEnd);
    for (i = 0; i <= n; i++) {
      p = bezPoint(P, tMax * i / n);
      d += (i === 0 ? 'M' : 'L') + xOfVol(p[0]).toFixed(2) + ' ' + yOfRet(p[1]).toFixed(2) + ' ';
    }
    return d.trim();
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var PROFILES = {
    dense: {
      count: 800, kappa: 2.5,        // 深度幂律：越大越偏上边界
      rMin: 0.85, rMax: 2.1,
      opLo: 0.26, opHi: 0.44, opCap: 0.60, topBonus: 0.16,
      tailOp: 0.65,                  // 低效下部透明度因子（保留下方可辨轮廓）
      mobileFactor: 0.72
    }
  };

  // 候选组合散点：先定风险位置 x，再用该 x 处的上/下边界约束收益位置。
  // 内边距 0.5–1.5 SVG 单位（随机但硬保证不越界）；u = rand^κ 造成上密下疏。
  function makePoints(prof, N) {
    var rnd = mulberry32(SEED);
    var points = [];
    var VOL_TOP = VOL_END - 0.45;      // 右上端内缩，避免点贴在曲线端点上
    for (var i = 0; i < N; i++) {
      var t = (rnd() + rnd()) / 2;
      t = Math.pow(t, 1.25);
      var vol = VOL_GMV + (0.02 + 0.98 * t) * (VOL_TOP - VOL_GMV);
      var x = clamp(xOfVol(vol) + (rnd() - 0.5) * 2.2, AXIS.x0 + 3, AXIS.x1 - 3);
      vol = volOf(x);                                 // 用最终 x 反算风险位置
      var up = branchAt(UPPER_BR, vol);
      var lo = lowGenAt(vol);
      var yUp = yOfRet(up), yLo = yOfRet(lo);
      var u = Math.pow(rnd(), prof.kappa);
      var padT = 0.5 + rnd() * 1.0;
      var padB = 0.5 + rnd() * 1.0;
      var avail = yLo - yUp - padT - padB;
      if (avail < 0.4) { padT = 0.45; padB = 0.45; avail = Math.max(0.2, yLo - yUp - 0.9); }
      var y = yUp + padT + avail * u;

      var col = PALETTE[Math.round(clamp(u, 0, 1) * (PALETTE.length - 1))];
      var w = Math.pow(Math.sin(Math.PI * clamp(t, 0, 1)), 0.6);
      var cb = 1 - Math.min(1, Math.max(0, u - 0.15) / 0.85);
      var rad = clamp(prof.rMin + (prof.rMax - prof.rMin) * w * (0.55 + 0.45 * cb), prof.rMin, prof.rMax);
      var op = prof.opLo + (prof.opHi - prof.opLo) * w * (0.5 + 0.5 * cb);
      if (u < 0.12) op += prof.topBonus;
      if (u > 0.85) op *= prof.tailOp;
      op = Math.min(prof.opCap, op);

      points.push({
        x: parseFloat(x.toFixed(1)),
        y: parseFloat(y.toFixed(1)),
        r: parseFloat(rad.toFixed(2)),
        fill: col,
        opacity: parseFloat(op.toFixed(3)),
        t: parseFloat(t.toFixed(4)),
        u: parseFloat(u.toFixed(4))
      });
    }
    return points;
  }

  // 坐标轴规格（克制、低透明度；手机端减少刻度并隐藏轴标题）
  function axesFor(mobile) {
    var axes = {
      x0: AXIS.x0, x1: AXIS.x1, y0: AXIS.yb, y1: AXIS.yt,
      ticksX: [], ticksY: [],
      titleX: mobile ? null : { text: '波动率', x: AXIS.x1, y: AXIS.yb - 7, anchor: 'end' },
      titleY: mobile ? null : { text: '预期收益率', x: AXIS.x0 + 2, y: AXIS.yt - 8, anchor: 'start' }
    };
    (mobile ? [0, 15, 30] : [0, 10, 20, 30]).forEach(function (v) {
      axes.ticksX.push({ x: parseFloat(xOfVol(v).toFixed(1)), label: v + '%' });
    });
    (mobile ? [10, 20] : [5, 10, 15, 20]).forEach(function (v) {
      axes.ticksY.push({ y: parseFloat(yOfRet(v).toFixed(1)), label: v + '%' });
    });
    return axes;
  }

  // 有效边界（上支）与 CAL：最大夏普在隐藏 Rf=3% 下参数搜索（t 网格 + 抛物线细化）
  function frontierSpec() {
    var upperPath = branchPath(UPPER_PTS, 180);
    var lowerPath = branchPath(LOWER_PTS, 90, LOWER_T_END);

    var N = 900, best = -Infinity, bestT = 0, k;
    var shArr = new Array(N + 1);
    for (k = 0; k <= N; k++) {
      var tk = k / N, pk = bezPoint(UPPER_PTS, tk);
      shArr[k] = (pk[1] - AXIS.rfPct) / Math.max(0.15, pk[0]);
      if (shArr[k] > best) { best = shArr[k]; bestT = tk; }
    }
    if (bestT > 0 && bestT < 1) {
      var kk = Math.round(bestT * N);
      var s0 = shArr[kk - 1], s1 = shArr[kk], s2 = shArr[kk + 1];
      var den = (s0 - 2 * s1 + s2);
      if (Math.abs(den) > 1e-12) {
        var delta = 0.5 * (s0 - s2) / den;
        if (Math.abs(delta) <= 1) bestT = (kk + delta) / N;
      }
    }
    var shP = bezPoint(UPPER_PTS, bestT);
    var volSh = shP[0], retSh = shP[1];
    var sharpeSh = (retSh - AXIS.rfPct) / volSh;
    var xSh = xOfVol(volSh), ySh = yOfRet(retSh);

    // 切线校验：CAL 斜率（ret/vol）与上支一阶导数比较
    var dv = bezDeriv(UPPER_PTS, bestT);
    var slopeCurve = dv[1] / dv[0];

    // CAL：自隐藏 Rf 锚点经切点，只保留绘图区内可见段
    var yRf = yOfRet(AXIS.rfPct);
    var kCal = (ySh - yRf) / (xSh - AXIS.x0);
    var xCal0 = AXIS.x0 + 3, xCal1 = AXIS.x1;
    if (kCal < 0) {
      var xTop = AXIS.x0 + (AXIS.yt - yRf) / kCal;
      if (xTop > xCal0 && xTop < xCal1) xCal1 = xTop;
    }
    var calPath = 'M' + xCal0.toFixed(2) + ' ' + (yRf + kCal * (xCal0 - AXIS.x0)).toFixed(2)
      + ' L' + xCal1.toFixed(2) + ' ' + (yRf + kCal * (xCal1 - AXIS.x0)).toFixed(2);

    return {
      upperPath: upperPath, lowerPath: lowerPath, calPath: calPath,
      maxSharpe: { x: parseFloat(xSh.toFixed(1)), y: parseFloat(ySh.toFixed(1)) },
      sharpe: sharpeSh, slopeCurve: slopeCurve,
      tangencyErr: Math.abs(slopeCurve - sharpeSh),
      volSh: volSh, retSh: retSh, t: bestT
    };
  }

  // 关键组合与外围锚点（构图位置固定：不随语言 / 视口写法变化）
  function markersFor() {
    var minVol = { x: parseFloat(xOfVol(VOL_GMV).toFixed(1)), y: parseFloat(yOfRet(UPPER_PTS[0][1]).toFixed(1)) };
    var curVol = 20.5, curFrac = 0.58;
    var curUp = branchAt(UPPER_BR, curVol), curLo = lowGenAt(curVol);
    var current = {
      x: parseFloat(xOfVol(curVol).toFixed(1)),
      y: parseFloat(yOfRet(curUp + (curLo - curUp) * curFrac).toFixed(1))
    };
    function anchor(vol, ret, r) {
      return { x: parseFloat(xOfVol(vol).toFixed(1)), y: parseFloat(yOfRet(ret).toFixed(1)), r: r };
    }
    return {
      minVol: minVol,
      current: current,
      anchors: {
        QQQ: anchor(26.4, branchAt(UPPER_BR, 26.4) + 0.62, 6.5),
        GLD: anchor(2.50, 1.05, 6.5),
        TLT: anchor(8.6, branchAt(LOWER_BR, 8.6) + 1.75, 6)
      }
    };
  }

  // 标签规格：文案 key 由页面 L() 解析；QQQ/GLD/TLT 为纯文本（key=null）
  function labelsFor(minVol, maxSharpe, current, anchors) {
    return [
      { key: 'landing.chart.minVol', zh: '经典 MV 最小波动', x: minVol.x + 12, y: minVol.y - 9, anchor: 'start', fill: 'rgba(241,239,233,0.6)' },
      { key: 'landing.chart.maxSharpe', zh: '经典 MV 最大夏普', x: maxSharpe.x + 13, y: maxSharpe.y + 4, anchor: 'start', fill: 'rgba(241,239,233,0.72)', twoLine: true },
      { key: 'landing.chart.current', zh: '当前组合', x: current.x - 13, y: current.y + 4, anchor: 'end', fill: 'rgba(241,239,233,0.6)' },
      { key: null, zh: 'QQQ', x: anchors.QQQ.x, y: anchors.QQQ.y - 12, anchor: 'middle', fill: 'rgba(241,239,233,0.55)' },
      { key: null, zh: 'GLD', x: anchors.GLD.x + 13, y: anchors.GLD.y - 9, anchor: 'start', fill: 'rgba(241,239,233,0.55)' },
      { key: null, zh: 'TLT', x: anchors.TLT.x, y: anchors.TLT.y + 13.5, anchor: 'middle', fill: 'rgba(241,239,233,0.55)', extra: 'lp-opt-outer-label-tlt' }
    ];
  }

  // ── 合同自检（供测试锁定；不参与渲染）──────────────────────────────────
  function lowerEndAudit() {
    var e = 1e-4;
    var p1 = bezPoint(LOWER_PTS, LOWER_T_END - e), p2 = bezPoint(LOWER_PTS, LOWER_T_END);
    var slope = (p2[1] - p1[1]) / (p2[0] - p1[0]);
    var pxPerRet = (AXIS.yb - AXIS.yt) / AXIS.retMax, pxPerVol = (AXIS.x1 - AXIS.x0) / AXIS.volMax;
    var prev = Infinity, monotone = true, hook = false, q, pt;
    for (q = 0; q <= 400; q++) {
      pt = bezPoint(LOWER_PTS, LOWER_T_END * q / 400);
      if (pt[1] > prev + 1e-9) monotone = false;
      prev = pt[1];
    }
    prev = Infinity;
    for (q = 300; q <= 400; q++) {
      pt = bezPoint(LOWER_PTS, LOWER_T_END * q / 400);
      if (pt[1] > prev + 1e-9) hook = true;
      prev = pt[1];
    }
    return {
      vol: +VOL_LOW_END.toFixed(2), ret: +RET_LOW_END.toFixed(2),
      slope: +slope.toFixed(5),
      slopeDeg: +(Math.atan(slope * pxPerRet / pxPerVol) * 180 / Math.PI).toFixed(3),
      monotone: monotone, hook: hook
    };
  }

  // GMV 处两支的切线夹角 / 柄长 / 曲率半径（G1 与 C1 判据）
  function noseAudit() {
    var du = [UPPER_PTS[1][0] - UPPER_PTS[0][0], UPPER_PTS[1][1] - UPPER_PTS[0][1]];
    var dl = [LOWER_PTS[1][0] - LOWER_PTS[0][0], LOWER_PTS[1][1] - LOWER_PTS[0][1]];
    var nu = Math.sqrt(du[0] * du[0] + du[1] * du[1]);
    var nl = Math.sqrt(dl[0] * dl[0] + dl[1] * dl[1]);
    // 沿边界绕行：入 = −U'(0)，出 = L'(0)（均为 3×柄向量）
    var inV = [-3 * du[0], -3 * du[1]], outV = [3 * dl[0], 3 * dl[1]];
    var cosA = (inV[0] * outV[0] + inV[1] * outV[1]) / (Math.hypot(inV[0], inV[1]) * Math.hypot(outV[0], outV[1]));
    var angDeg = Math.acos(Math.max(-1, Math.min(1, cosA))) * 180 / Math.PI;
    function radius(P, d) {
      var d2 = [P[2][0] - 2 * P[1][0] + P[0][0], P[2][1] - 2 * P[1][1] + P[0][1]];
      var cr = Math.abs(d[0] * d2[1] - d[1] * d2[0]);
      var len = Math.hypot(d[0], d[1]);
      return cr < 1e-9 ? Infinity : (len * len * len) / ((2 / 3) * cr);
    }
    return {
      handleUpper: +nu.toFixed(3), handleLower: +nl.toFixed(3),
      handleDiffPct: +(100 * Math.abs(nu - nl) / Math.max(nu, nl)).toFixed(2),
      tangentAngleDeg: +angDeg.toFixed(4),
      g1: angDeg < 0.01, c1: angDeg < 0.01 && Math.abs(nu - nl) / Math.max(nu, nl) < 0.01,
      radiusUpper: +radius(UPPER_PTS, du).toFixed(2), radiusLower: +radius(LOWER_PTS, dl).toFixed(2)
    };
  }

  // 全部散点越界计数 + 到边界的最小留白（SVG 单位）
  function boundaryAudit(points) {
    var upOutside = 0, lowOutside = 0, allOutside = 0, upGap = Infinity, lowGap = Infinity;
    for (var i = 0; i < points.length; i++) {
      var p = points[i], pv = volOf(p.x), pr = retOf(p.y);
      var du = pr - branchAt(UPPER_BR, pv), dl = lowGenAt(pv) - pr;
      if (du > 0) { upOutside++; allOutside++; }
      if (dl > 0) { lowOutside++; allOutside++; }
      if (-du < upGap) upGap = -du;
      if (-dl < lowGap) lowGap = -dl;
    }
    var pxPerRet = (AXIS.yb - AXIS.yt) / AXIS.retMax;
    var minGap = Infinity, gapAtVol = 0;
    for (var v = VOL_GMV + 0.05; v <= VOL_LOW_END; v += 0.05) {
      var g = branchAt(UPPER_BR, v) - branchAt(LOWER_BR, v);
      if (g < minGap) { minGap = g; gapAtVol = v; }
    }
    return {
      upperOutside: upOutside, lowerOutside: lowOutside, allOutside: allOutside,
      upperMarginMin: +(upGap * pxPerRet).toFixed(2), lowerMarginMin: +(lowGap * pxPerRet).toFixed(2),
      minBranchGap: +minGap.toFixed(2), gapAtVol: +gapAtVol.toFixed(2),
      lengthRatio: +((VOL_LOW_END - VOL_GMV) / (VOL_END - VOL_GMV)).toFixed(3)
    };
  }

  // 深度分带（u=0 上支 → u=1 下支）：上密下疏的量化口径
  function densityAudit(points) {
    var top = 0, mid = 0, low = 0, tail = 0;
    for (var i = 0; i < points.length; i++) {
      var u = points[i].u;
      if (u < 0.20) top++;
      else if (u < 0.55) mid++;
      else if (u < 0.85) low++;
      else tail++;
    }
    var n = points.length;
    return {
      n: n, top_0_20: top, mid_20_55: mid, low_55_85: low, tail_85_100: tail,
      topShare: +(top / n).toFixed(3), tailShare: +(tail / n).toFixed(3),
      topOverTailDensity: +(top / Math.max(1, tail)).toFixed(2)
    };
  }

  function describe(model) {
    var b = boundaryAudit(model.points);
    var f = frontierSpec();
    var curVol = volOf(model.current.x), curRet = retOf(model.current.y);
    return {
      count: model.count, seed: SEED,
      lowerEnd: lowerEndAudit(), nose: noseAudit(),
      bounds: b,
      density: densityAudit(model.points),
      sharpe: +f.sharpe.toFixed(3), tangencyErr: +f.tangencyErr.toFixed(4),
      slopeCurve: +f.slopeCurve.toFixed(3),
      maxSharpeVol: +f.volSh.toFixed(2), maxSharpeRet: +f.retSh.toFixed(2),
      currentInside: curRet < branchAt(UPPER_BR, curVol) && curRet > lowGenAt(curVol),
      rfPct: AXIS.rfPct
    };
  }

  function build(candidate, opts) {
    opts = opts || {};
    var prof = PROFILES[candidate] || PROFILES.dense;
    var mobile = !!opts.mobile;
    var N = mobile ? Math.round(prof.count * prof.mobileFactor) : prof.count;
    var points = makePoints(prof, N);
    var front = frontierSpec();
    var mk = markersFor();
    var model = {
      mobile: mobile, count: N, points: points,
      upperPath: front.upperPath, lowerPath: front.lowerPath, calPath: front.calPath,
      axes: axesFor(mobile),
      minVol: mk.minVol, maxSharpe: front.maxSharpe, current: mk.current,
      anchors: mk.anchors,
      labels: labelsFor(mk.minVol, front.maxSharpe, mk.current, mk.anchors),
      controlPoints: { upper: UPPER_PTS, lower: LOWER_PTS },
      view: VIEW, profile: prof
    };
    model.describe = function () { return describe(model); };
    return model;
  }

  var api = {
    build: build,
    AXIS: AXIS, PALETTE: PALETTE, SEED: SEED,
    UPPER_PTS: UPPER_PTS, LOWER_PTS: LOWER_PTS,
    LOWER_T_END: LOWER_T_END, VOL_LOW_END: VOL_LOW_END, RET_LOW_END: RET_LOW_END,
    xOfVol: xOfVol, yOfRet: yOfRet, volOf: volOf, retOf: retOf,
    upperAt: function (v) { return branchAt(UPPER_BR, v); },
    lowerAt: function (v) { return branchAt(LOWER_BR, v); },
    lowGenAt: lowGenAt,
    pathOf: branchPath,
    frontSpec: frontierSpec,
    audit: { nose: noseAudit, lowerEnd: lowerEndAudit }
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
  if (typeof window !== 'undefined') { window.RZHeroFrontier = api; }
}
