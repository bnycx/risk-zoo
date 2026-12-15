// risk-spectrum.js
//
// Risk contribution spectrum —— Optimization 结果卡 Bar 的唯一配色源。
//
// 职责边界（只允许做这些）：
//   · 把风险贡献数值映射成一条连续的暖色色谱（金 → 暖棕红 → 砖红 → 酒红）；
//   · 用固定三段空间分配决定「数值落在谱上的哪个位置」；
//   · 输出每张优化组合 Card 底部各自的色谱图例 HTML（同一函数、同一固定刻度）。
//
// 明确不做：
//   · 不计算风险贡献、不读权重、不读后端、不访问 DOM、不保存任何状态；
//   · 不决定 Bar 宽度 / 高度 / 排序 / 结构（宽度算法完全留在 charts-frontier.js 原处）；
//   · 不为其他图表复用，不建立通用配色框架、不新增依赖。
//
// 位置口径（唯一的位置映射）：谱长不再按 −100…+100 线性平均铺开，而是固定三段：
//   −100 → 0%、0 → 20%、+50 → 80%、+100 → 100%（0–50% 这一段吃掉 60% 的谱长）。
//   这是全局常量，所有优化器 / 所有卡片共用，永不随当次数据分布改变。
// 颜色口径：控制点直接按「谱上位置」定义，档间在 OKLab 直角坐标内线性插值。
// Bar 与图例都走 rcSpectrumPosition → rcColorAtPosition，不存在第二套位置表或色值表；
// 不做 sRGB 直接线性插值（中段发灰、端点色相失真），也不做 sqrt / 分位数 / log 等隐藏变换。

// 固定控制点：[谱上位置 0–1, 颜色]。位置由上面的三段分配决定，颜色按 0–50% 最密的节奏布置：
//   0.00 −100%  克制的褪色金（仅表达负值方向）
//   0.20    0%  较沉的暖棕红（不能看起来已代表明显风险）
//   0.26   +5%  0–50% 内第一档，使 5.8% 与 0% 可辨
//   0.38  +15%  常见持仓区间，与 5.8% 明显拉开
//   0.56  +30%  与 14.2% 明显拉开
//   0.80  +50%  明确的砖红
//   1.00 +100%  全谱最深酒红
// 整条仍为暖色（金 → 暖棕红 → 砖红 → 酒红）；无青/蓝/绿、无纯白断点、无荧光色。
const RC_SPECTRUM_STOPS = [
  [0, '#9c906e'], [0.2, '#8e6c59'], [0.26, '#8b5b48'], [0.38, '#834435'],
  [0.56, '#752c26'], [0.8, '#631a1e'], [1, '#4f101a'],
];

// 缺失/非有限风险贡献的既有中性灰（= 站点 --ink-3 文本灰），不参与色谱。
const RC_SPECTRUM_MISSING = '#8f8b81';

// 色彩刻度与历史口径的定点：颜色/刻度都按 −100…+100 定义，不随当次 RC 范围重新归一化。
const RC_SPECTRUM_DOMAIN = 100;

function rcHexToOklab(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lin = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const r = lin((n >> 16) & 255), g = lin((n >> 8) & 255), b = lin(n & 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

function rcOklabToHex(lab) {
  const l = lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2];
  const m = lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2];
  const s = lab[0] - 0.0894841775 * lab[1] - 1.2914855480 * lab[2];
  const r = 4.0767416621 * l ** 3 - 3.3077115913 * m ** 3 + 0.2309699292 * s ** 3;
  const g = -1.2684380046 * l ** 3 + 2.6097574011 * m ** 3 - 0.3413193965 * s ** 3;
  const b = -0.0041960863 * l ** 3 - 0.7034186147 * m ** 3 + 1.7076147010 * s ** 3;
  const enc = (v) => {
    const x = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(x * 255))).toString(16).padStart(2, '0');
  };
  return '#' + enc(r) + enc(g) + enc(b);
}

// 控制点的 OKLab 预计算（各档只算一次，运行时不重复转换）。
const RC_SPECTRUM_LAB = RC_SPECTRUM_STOPS.map((s) => rcHexToOklab(s[1]));

// 数值 → 谱上位置（0–1）。固定三段，全部常量，不看当次数据：
//   −100 以下 → 0；−100…0 → 0…0.20；0…50 → 0.20…0.80；50…100 → 0.80…1；100 以上 → 1。
// 单调不减，故相邻控制点之间不会出现回退位置或硬边界。
function rcSpectrumPosition(value) {
  if (value <= -RC_SPECTRUM_DOMAIN) return 0;
  if (value >= RC_SPECTRUM_DOMAIN) return 1;
  if (value < 0) return (value + RC_SPECTRUM_DOMAIN) / RC_SPECTRUM_DOMAIN * 0.2;
  if (value <= 50) return 0.2 + value / 50 * 0.6;
  return 0.8 + (value - 50) / 50 * 0.2;
}

// 位置 → 控制点区间左索引：给档间线性插值用。
function rcSpectrumSegment(p) {
  let i = 0;
  while (i < RC_SPECTRUM_STOPS.length - 2 && p > RC_SPECTRUM_STOPS[i + 1][0]) i++;
  return i;
}

// 谱上位置 → 颜色（0–1）。控制点之间在 OKLab 直角坐标内线性插值，全程连续。
function rcColorAtPosition(p) {
  const q = Math.max(0, Math.min(1, p));
  const i = rcSpectrumSegment(q);
  const p0 = RC_SPECTRUM_STOPS[i][0], p1 = RC_SPECTRUM_STOPS[i + 1][0];
  const k = (q - p0) / (p1 - p0);
  const a = RC_SPECTRUM_LAB[i], b = RC_SPECTRUM_LAB[i + 1];
  return rcOklabToHex([0, 1, 2].map((j) => a[j] + (b[j] - a[j]) * k));
}

// 风险贡献 → 颜色。value/maxAbs 为百分点数值（同尺度），先折成 −100…100 的百分点，再走唯一的位置映射。
// 生产调用固定传 RC_SPECTRUM_DOMAIN（= 100），故颜色按全域映射、跨优化器可比；
// 超出 ±100% 由 rcSpectrumPosition 钳制到两端（不扩展图例范围）。
// 缺失/非数值 → null（调用方用 RC_SPECTRUM_MISSING）；maxAbs ≤ 0 → 取 0% 控制点颜色。
function riskContributionColor(value, maxAbs) {
  if (typeof value !== 'number' || !isFinite(value)) return null;
  if (typeof maxAbs !== 'number' || !isFinite(maxAbs) || maxAbs <= 0) return RC_SPECTRUM_STOPS[1][1];
  return rcColorAtPosition(rcSpectrumPosition(value / maxAbs * RC_SPECTRUM_DOMAIN));
}

// 图例渐变：在「谱上位置」均匀采样 2.5%（40 段），并把控制点位置并入采样点，
// 保证折角落在真实位置、CSS 的 sRGB 分段插值不偏离 OKLab 路径（图例与 Bar 不可能分叉）。
function rcSpectrumGradient() {
  const ps = [];
  for (let i = 0; i <= 40; i++) ps.push(i / 40);
  for (const s of RC_SPECTRUM_STOPS) if (!ps.includes(s[0])) ps.push(s[0]);
  ps.sort((a, b) => a - b);
  return `linear-gradient(90deg,${ps.map((p) => `${rcColorAtPosition(p)} ${Math.round(p * 1000) / 10}%`).join(',')})`;
}

// 刻度：只显示一头一尾（−100% / +100%）。三段映射是内部颜色机制，不把 0 / +50 拐点做成可见文字，
// 否则 128px 内四个标签必然相撞（实测 −100% 与 0 重叠 9px、+50% 与 +100% 重叠 20px）。
// 两个端点由容器 space-between 贴住左右边缘，同一基线、单行、不重叠、不越界。
// 数值即方向语义，故不新增文案 key；符号与 RC 显示同用 U+2212。
function rcSpectrumTicks() {
  return `<span class="rc-spectrum-ticks"><span>−${RC_SPECTRUM_DOMAIN}%</span><span>+${RC_SPECTRUM_DOMAIN}%</span></span>`;
}

// 连续色谱图例：桌面为「标题 + 紧邻其右的刻度组」单行左对齐（≤640px 由 CSS 转纵向）。
// 渐变与 Bar 颜色同源（同一个 rcColorAtPosition 采样），CSS 侧不出现第二套色值；
// 标题复用结果表头列名（同一概念不建第二套文案）；辅助长句已按产品要求删除。
function riskSpectrumLegendHtml() {
  return `<div class="rc-spectrum"><span class="rc-spectrum-label">${RZLang.t('optimization.card.column.riskContribution')}</span>`
    + `<span class="rc-spectrum-scale"><span class="rc-spectrum-gradient" style="background:${rcSpectrumGradient()}"></span>`
    + rcSpectrumTicks()
    + `</span></div>`;
}
