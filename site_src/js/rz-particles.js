// public/js/rz-particles.js — Risk Zoo 全屏 Particles 背景（Soft · 正式版）
// ═════════════════════════════════════════════════════════════════════════════
// 版权与许可（必须随文件保留；完整文本见仓库根 THIRD_PARTY_NOTICES.md）
//
// 渲染核心适配自 React Bits — Particles 组件（作者 David Haz）：
//   上游仓库：https://github.com/DavidHDev/react-bits
//   组件页面：https://reactbits.dev/backgrounds/particles
//   源码路径：src/content/Backgrounds/Particles/Particles.jsx
//   采用版本：commit e12c22192ac7b4b452c5e2feb9b586d74765d696（2026-10-19）
//   许可证：MIT + Commons Clause License Condition v1.0
//   Copyright (c) 2026 David Haz
//
// 上游许可要点（完整文本见 THIRD_PARTY_NOTICES.md）：
//   允许：作为应用程序 / 网站 / 产品的一部分使用、复制、修改、合并、发布、
//        分发，包括任何商业目的；
//   禁止：单独售卖、再许可、再分发该组件本身（含移植版）——无论单独、打包或移植形态；
//   要求：所有副本或实质性部分须包含上述版权声明与许可声明。
//
// Risk Zoo 修改说明（相对上游采用版本）：
//   1. 去 React 框架化：React 组件外壳 → 零依赖经典脚本（本站非 React，不引入运行时/框架/依赖）；
//   2. 容器 .particles-container（position:relative）→ position:fixed 全屏画布；
//   3. 移除未使用特性：connections 连线渲染、clickBurst 点击爆发、drift 漂移、
//      lightMode、alphaParticles、非 circle 形状、repel/attract 悬停效果，
//      及着色器内对应死分支与 CPU 侧投影循环（无连线消费者时其输出无使用者）；
//   4. 保留路径的数学与参考实现一致（种子布局、bob 摆动、旋转矩阵、透视投影、
//      twinkle / glow / parallax 语义）；
//   5. 新增站点规范：移动视口粒子数降级、DPR 上限、prefers-reduced-motion 静态帧、
//      页面隐藏暂停 / 恢复继续、pagehide 完整清理、WebGL2 不可用静默退出。
// ═════════════════════════════════════════════════════════════════════════════

/* ── Soft 正式锁定参数（变更须经正式授权） ── */
var RZP_PARTICLE_COUNT = 200;
var RZP_MOBILE_PARTICLE_COUNT = 110;
var RZP_MOBILE_COUNT_FACTOR = 0.55;
var RZP_PARTICLE_SPREAD = 11;
var RZP_SPEED = 0.065;
var RZP_PARTICLE_BASE_SIZE = 95;
var RZP_GLOW = 0.28;
var RZP_TWINKLE = 0.18;
var RZP_OPACITY = 0.58;
var RZP_HOVER_FACTOR = 0.08;
var RZP_MOBILE_HOVER_FACTOR = 0.02;
var RZP_MAX_DPR = 2;
var RZP_PALETTE = ['#ffffff'];

/* ── 渲染常量（与上游参考实现一致） ── */
var RZP_CAMERA_DISTANCE = 20;
var RZP_SIZE_RANDOMNESS = 1;
var RZP_DEPTH = 10;
var RZP_FOCAL = 1 / Math.tan((7.5 * Math.PI) / 180);
var RZP_NEAR = 0.1;
var RZP_FAR = 100;
var RZP_INTRO_SECONDS = 1.8;

/* ── 顶点着色器（适配自上游；仅保留 Soft 使用中的路径） ── */
var RZP_PARTICLE_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec3 aPosition;
layout(location = 2) in vec4 aRandom;
layout(location = 3) in vec3 aColor;
uniform mat3 uRotation;
uniform vec3 uOffset;
uniform float uSpread;
uniform float uTime;
uniform float uCamera;
uniform float uAspect;
uniform vec2 uView;
uniform float uRatio;
uniform float uSize;
uniform float uRandomness;
uniform float uGlow;
uniform float uTwinkle;
uniform float uReveal;
out vec2 vLocal;
out float vRadius;
out float vHalo;
out float vAlpha;
out float vSeed;
out vec3 vColor;

vec3 bob(vec4 r, float t) {
  return vec3(
    sin(t * r.z + 6.28 * r.w) * mix(0.1, 1.5, r.x),
    sin(t * r.y + 6.28 * r.x) * mix(0.1, 1.5, r.w),
    sin(t * r.w + 6.28 * r.y) * mix(0.1, 1.5, r.z)
  );
}

void main() {
  vec3 pos = aPosition * uSpread;
  pos.z *= ${RZP_DEPTH.toFixed(1)};
  vec3 wobble = bob(aRandom, uTime);
  vec3 world = uRotation * pos + uOffset + wobble;
  vec3 view = world - vec3(0.0, 0.0, uCamera);
  float ahead = -view.z;
  if (ahead < ${RZP_NEAR.toFixed(2)} || ahead > ${RZP_FAR.toFixed(1)}) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 ndc = vec2(view.x * ${RZP_FOCAL.toFixed(6)} / uAspect, view.y * ${RZP_FOCAL.toFixed(6)}) / ahead;
  vec2 screen = (ndc * 0.5 + 0.5) * uView;
  float diameter = uSize * (1.0 + uRandomness * (aRandom.x - 0.5)) / ahead;
  float device = diameter * uRatio;
  float radius = max(diameter, 1.0 / uRatio) * 0.5;
  float coverage = min(1.0, device * device);
  float halo = uGlow > 0.0 ? radius * 2.5 + 2.0 : 0.0;
  float extent = radius + halo + 1.5;
  float twinkle = 1.0 - uTwinkle * 0.6 * (0.5 + 0.5 * sin(uTime * (6.0 + aRandom.y * 14.0) + aRandom.w * 40.0));
  float far = smoothstep(${RZP_FAR.toFixed(1)}, ${(RZP_FAR * 0.9).toFixed(1)}, ahead);
  float reveal = clamp(uReveal * 1.6 - aRandom.z * 0.6, 0.0, 1.0);
  vLocal = aCorner * extent;
  vRadius = radius;
  vHalo = halo;
  vSeed = aRandom.y;
  vAlpha = min(1.0, coverage * twinkle) * far * smoothstep(1.0, 4.0, ahead) * reveal * reveal;
  vColor = aColor;
  gl_Position = vec4((screen + aCorner * extent) / uView * 2.0 - 1.0, 0.0, 1.0);
}`;

/* ── 片元着色器（适配自上游；仅保留 circle 形状 + halo + shimmer） ── */
var RZP_PARTICLE_FRAGMENT = `#version 300 es
precision highp float;
uniform float uGlow;
uniform float uRatio;
uniform float uTime;
uniform float uOpacity;
in vec2 vLocal;
in float vRadius;
in float vHalo;
in float vAlpha;
in float vSeed;
in vec3 vColor;
out vec4 outColor;

void main() {
  float soft = 0.7 / uRatio;
  float d = length(vLocal);
  float shape = 1.0 - smoothstep(vRadius - soft, vRadius + soft, d);
  float halo = vHalo > 0.0 ? exp(-d / (vHalo * 0.35)) * uGlow * 0.4 : 0.0;
  float alpha = clamp(shape + halo * (1.0 - shape), 0.0, 1.0) * vAlpha * uOpacity;
  if (alpha < 0.002) discard;
  vec2 uv = vLocal / max(vRadius * 2.0, 0.0001) + 0.5;
  vec3 color = clamp(vColor + 0.2 * sin(uv.yxx + uTime + vSeed * 6.28), 0.0, 1.0);
  outColor = vec4(color * alpha, alpha);
}`;

/* ── 工具函数（与上游参考实现一致） ── */
function rzpClamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function rzpCompileShader(gl, type, source) {
  var shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
}

function rzpLinkProgram(gl, vertexSource, fragmentSource) {
  var vertex = rzpCompileShader(gl, gl.VERTEX_SHADER, vertexSource);
  var fragment = rzpCompileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  var program = gl.createProgram();
  if (!vertex || !fragment || !program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  var uniforms = {};
  var count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (var i = 0; i < count; i++) {
    var info = gl.getActiveUniform(program, i);
    if (info) uniforms[info.name.replace('[0]', '')] = gl.getUniformLocation(program, info.name);
  }
  return { program: program, uniforms: uniforms };
}

function rzpSeededRandom(seed) {
  var state = seed >>> 0;
  return function () {
    state = (state + 0x6d2b79f5) >>> 0;
    var t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rzpEaseOutCubic(t) {
  return 1 - Math.pow(1 - rzpClamp(t, 0, 1), 3);
}

function rzpParseColor(value) {
  if (rzpColorCache.has(value)) return rzpColorCache.get(value);
  var rgb = [1, 1, 1];
  if (rzpProbe) {
    rzpProbe.clearRect(0, 0, 1, 1);
    rzpProbe.fillStyle = '#ffffff';
    rzpProbe.fillStyle = value;
    rzpProbe.fillRect(0, 0, 1, 1);
    var data = rzpProbe.getImageData(0, 0, 1, 1).data;
    rgb = [data[0] / 255, data[1] / 255, data[2] / 255];
  }
  rzpColorCache.set(value, rgb);
  return rgb;
}

/* ── 运行时状态（经典脚本共享词法作用域；全部 rzp 前缀，不挂 window） ── */
var rzpCanvas = null;
var rzpGl = null;
var rzpDots = null;
var rzpProbe = null;
var rzpColorCache = new Map();
var rzpResizeObserver = null;
var rzpMotionQuery = null;
var rzpReduce = false;
var rzpCoarsePointer = false;
var rzpHoverFactor = RZP_HOVER_FACTOR;
var rzpRaf = 0;
var rzpLast = 0;
var rzpStaticDrawn = false;
var rzpDisposed = false;
var rzpView = { width: 1, height: 1, ratio: 1 };
var rzpPointer = { inside: false, nx: 0, ny: 0 };
var rzpState = { clock: 0, spin: 0, offsetX: 0, offsetY: 0, reveal: 1 };
var rzpCloud = { key: '', count: 0 };
var rzpBuffers = {};
var rzpSettings = {
  count: RZP_PARTICLE_COUNT,
  spread: RZP_PARTICLE_SPREAD,
  speed: RZP_SPEED,
  colors: RZP_PALETTE,
  mouse: true,
  size: RZP_PARTICLE_BASE_SIZE,
  randomness: RZP_SIZE_RANDOMNESS,
  camera: RZP_CAMERA_DISTANCE,
  rotate: true,
  glow: RZP_GLOW,
  twinkle: RZP_TWINKLE,
  opacity: RZP_OPACITY,
  intro: true
};

/* ── 粒子数解析：桌面 200；移动视口按面积降级，下限 110 ── */
function rzpResolveCount() {
  var area = (window.innerWidth * window.innerHeight) / (1440 * 900);
  var scale = Math.max(RZP_MOBILE_COUNT_FACTOR, Math.min(1, area));
  rzpSettings.count = Math.max(RZP_MOBILE_PARTICLE_COUNT, Math.round(RZP_PARTICLE_COUNT * scale));
}

/* ── 种子云构建（单位球均匀采样 + cbrt 径向；固定种子 1） ── */
function rzpBuildCloud(s) {
  var key = s.count + '|' + s.colors.join(',');
  if (key === rzpCloud.key) return;
  rzpCloud.key = key;
  var next = rzpSeededRandom(1);
  var total = s.count;
  var positions = new Float32Array(total * 3);
  var randoms = new Float32Array(total * 4);
  var tints = new Float32Array(total * 3);
  var swatches = s.colors.map(rzpParseColor);
  var gl = rzpGl;
  for (var i = 0; i < total; i++) {
    var x;
    var y;
    var z;
    var len;
    do {
      x = next() * 2 - 1;
      y = next() * 2 - 1;
      z = next() * 2 - 1;
      len = x * x + y * y + z * z;
    } while (len > 1 || len === 0);
    var r = Math.cbrt(next());
    positions.set([x * r, y * r, z * r], i * 3);
    randoms.set([next(), next(), next(), next()], i * 4);
    tints.set(swatches[Math.floor(next() * swatches.length)], i * 3);
  }
  rzpCloud.count = total;
  gl.bindBuffer(gl.ARRAY_BUFFER, rzpBuffers.position);
  gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, rzpBuffers.random);
  gl.bufferData(gl.ARRAY_BUFFER, randoms, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, rzpBuffers.color);
  gl.bufferData(gl.ARRAY_BUFFER, tints, gl.STATIC_DRAW);
}

/* ── 旋转矩阵（Euler 合成，与上游参考实现一致） ── */
function rzpRotationMatrix(s) {
  var elapsed = rzpState.clock * 1000;
  var x = s.rotate ? Math.sin(elapsed * 0.0002) * 0.1 : 0;
  var y = s.rotate ? Math.cos(elapsed * 0.0005) * 0.15 : 0;
  var z = s.rotate ? rzpState.spin : 0;
  var sx = Math.sin(x);
  var cx = Math.cos(x);
  var sy = Math.sin(y);
  var cy = Math.cos(y);
  var sz = Math.sin(z);
  var cz = Math.cos(z);
  return [
    cy * cz + sy * sx * sz, cx * sz, -sy * cz + cy * sx * sz,
    -cy * sz + sy * sx * cz, cx * cz, sy * sz + cy * sx * cz,
    sy * cx, -sx, cy * cx
  ];
}

/* ── 入场位移（intro reveal：镜头由远及近） ── */
function rzpOffsetZ() {
  return -(1 - rzpEaseOutCubic(rzpState.reveal)) * 70;
}

/* ── 渲染一帧（GPU 投影；CPU 仅维护旋转/位移/时钟） ── */
function rzpRenderFrame() {
  var s = rzpSettings;
  var gl = rzpGl;
  rzpBuildCloud(s);
  var matrix = rzpRotationMatrix(s);
  var u = rzpDots.uniforms;
  gl.viewport(0, 0, rzpCanvas.width, rzpCanvas.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.useProgram(rzpDots.program);
  gl.bindVertexArray(rzpBuffers.dotVao);
  gl.uniformMatrix3fv(u.uRotation, false, matrix);
  gl.uniform3f(u.uOffset, rzpState.offsetX, rzpState.offsetY, rzpOffsetZ());
  gl.uniform1f(u.uSpread, s.spread);
  gl.uniform1f(u.uTime, rzpState.clock);
  gl.uniform1f(u.uCamera, s.camera);
  gl.uniform1f(u.uAspect, rzpView.width / rzpView.height);
  gl.uniform2f(u.uView, rzpView.width, rzpView.height);
  gl.uniform1f(u.uRatio, rzpView.ratio);
  gl.uniform1f(u.uSize, s.size);
  gl.uniform1f(u.uRandomness, s.randomness);
  gl.uniform1f(u.uGlow, s.glow);
  gl.uniform1f(u.uTwinkle, s.twinkle);
  gl.uniform1f(u.uReveal, rzpState.reveal);
  gl.uniform1f(u.uOpacity, s.opacity);
  gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, rzpCloud.count);
  gl.bindVertexArray(null);
}

/* ── 动画帧：时钟/自旋/parallax 缓动/reveal 推进 ── */
function rzpAnimationFrame(now) {
  rzpRaf = 0;
  if (rzpDisposed || document.hidden) return;
  var s = rzpSettings;
  var dt = rzpLast ? rzpClamp((now - rzpLast) / 1000, 0.0005, 0.05) : 1 / 60;
  rzpLast = now;
  var motion = rzpReduce ? 0 : 1;
  var pace = dt * s.speed * motion;
  rzpState.clock += pace;
  if (s.rotate) rzpState.spin += pace * 0.6;
  var engaged = s.mouse && rzpPointer.inside && !rzpReduce;
  var follow = 1 - Math.exp(-dt / 0.35);
  if (engaged) {
    rzpState.offsetX += (-rzpPointer.nx * rzpHoverFactor - rzpState.offsetX) * follow;
    rzpState.offsetY += (-rzpPointer.ny * rzpHoverFactor - rzpState.offsetY) * follow;
  }
  if (!s.intro || rzpReduce) rzpState.reveal = 1;
  else if (rzpState.reveal < 1) rzpState.reveal = Math.min(1, rzpState.reveal + dt / RZP_INTRO_SECONDS);
  rzpRenderFrame();
  rzpRaf = requestAnimationFrame(rzpAnimationFrame);
}

/* ── 循环唤醒：reduced-motion 只绘一帧静态，不进入持续动画 ── */
function rzpWakeLoop() {
  if (rzpDisposed) return;
  if (rzpReduce) {
    if (!rzpStaticDrawn) {
      rzpRenderFrame();
      rzpStaticDrawn = true;
    }
    return;
  }
  if (!rzpRaf && !document.hidden) rzpRaf = requestAnimationFrame(rzpAnimationFrame);
}

/* ── 尺寸/DPR：DPR 上限 2；粒子数随视口面积重新解析 ── */
function rzpResizeCanvas() {
  if (rzpDisposed) return;
  var width = Math.max(1, rzpCanvas.clientWidth);
  var height = Math.max(1, rzpCanvas.clientHeight);
  var dpr = Math.min(window.devicePixelRatio || 1, RZP_MAX_DPR);
  rzpView.width = width;
  rzpView.height = height;
  rzpCanvas.width = Math.max(1, Math.round(width * dpr));
  rzpCanvas.height = Math.max(1, Math.round(height * dpr));
  rzpView.ratio = rzpCanvas.width / width;
  rzpResolveCount();
  rzpRenderFrame();
  rzpWakeLoop();
}

/* ── 指针定位（画布 pointer-events:none，事件监听挂在 window） ── */
function rzpLocatePointer(event) {
  var rect = rzpCanvas.getBoundingClientRect();
  var x = event.clientX - rect.left;
  var y = event.clientY - rect.top;
  rzpPointer.inside = x >= 0 && y >= 0 && x <= rect.width && y <= rect.height;
  rzpPointer.nx = (x / Math.max(1, rect.width)) * 2 - 1;
  rzpPointer.ny = -((y / Math.max(1, rect.height)) * 2 - 1);
}

function rzpOnPointerMove(event) {
  rzpLocatePointer(event);
  rzpWakeLoop();
}

function rzpOnPointerLeave() {
  rzpPointer.inside = false;
}

function rzpOnVisibility() {
  rzpLast = 0;
  rzpWakeLoop();
}

function rzpOnMotionChange() {
  if (!rzpMotionQuery) return;
  rzpReduce = rzpMotionQuery.matches;
  if (rzpReduce) {
    cancelAnimationFrame(rzpRaf);
    rzpRaf = 0;
    rzpState.reveal = 1;
    rzpRenderFrame();
    rzpStaticDrawn = true;
  } else {
    rzpStaticDrawn = false;
    rzpLast = 0;
    rzpWakeLoop();
  }
}

/* ── 初始化：VAO/属性绑定 ── */
function rzpInitBuffers() {
  var gl = rzpGl;
  var corners = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, corners);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  rzpBuffers.position = gl.createBuffer();
  rzpBuffers.random = gl.createBuffer();
  rzpBuffers.color = gl.createBuffer();
  rzpBuffers.dotVao = gl.createVertexArray();
  gl.bindVertexArray(rzpBuffers.dotVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, corners);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, rzpBuffers.position);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
  gl.vertexAttribDivisor(1, 1);
  gl.bindBuffer(gl.ARRAY_BUFFER, rzpBuffers.random);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
  gl.vertexAttribDivisor(2, 1);
  gl.bindBuffer(gl.ARRAY_BUFFER, rzpBuffers.color);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 3, gl.FLOAT, false, 0, 0);
  gl.vertexAttribDivisor(3, 1);
  gl.bindVertexArray(null);
}

/* ── 初始化：事件接线（含 pagehide 完整清理） ── */
function rzpWireEvents() {
  rzpMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  if (typeof ResizeObserver !== 'undefined') {
    rzpResizeObserver = new ResizeObserver(rzpResizeCanvas);
    rzpResizeObserver.observe(rzpCanvas);
  }
  window.addEventListener('resize', rzpResizeCanvas);
  window.addEventListener('pointermove', rzpOnPointerMove, { passive: true });
  document.documentElement.addEventListener('pointerleave', rzpOnPointerLeave);
  document.addEventListener('visibilitychange', rzpOnVisibility);
  if (rzpMotionQuery && rzpMotionQuery.addEventListener) {
    rzpMotionQuery.addEventListener('change', rzpOnMotionChange);
  }
  window.addEventListener('pagehide', rzpCleanup);
  window.addEventListener('beforeunload', rzpCleanup);
}

/* ── 完整清理：取消帧/断开观察者/移除监听/释放 GL 上下文/移除画布 ── */
function rzpCleanup() {
  rzpDisposed = true;
  cancelAnimationFrame(rzpRaf);
  rzpRaf = 0;
  if (rzpResizeObserver) rzpResizeObserver.disconnect();
  window.removeEventListener('resize', rzpResizeCanvas);
  window.removeEventListener('pointermove', rzpOnPointerMove);
  document.documentElement.removeEventListener('pointerleave', rzpOnPointerLeave);
  document.removeEventListener('visibilitychange', rzpOnVisibility);
  if (rzpMotionQuery && rzpMotionQuery.removeEventListener) {
    rzpMotionQuery.removeEventListener('change', rzpOnMotionChange);
  }
  window.removeEventListener('pagehide', rzpCleanup);
  window.removeEventListener('beforeunload', rzpCleanup);
  try {
    var ext = rzpGl.getExtension('WEBGL_lose_context');
    if (ext) ext.loseContext();
  } catch (e) { /* 静默 */ }
  if (rzpCanvas.parentNode) rzpCanvas.parentNode.removeChild(rzpCanvas);
}

/* ── 启动：WebGL2 不可用或着色器失败时静默退出，不影响页面 ── */
function rzpInitBackground() {
  rzpCanvas = document.createElement('canvas');
  rzpCanvas.className = 'rz-particles-canvas';
  rzpCanvas.setAttribute('aria-hidden', 'true');
  try {
    rzpGl = rzpCanvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false
    });
  } catch (e) {
    rzpGl = null;
  }
  if (!rzpGl) return;
  try {
    rzpDots = rzpLinkProgram(rzpGl, RZP_PARTICLE_VERTEX, RZP_PARTICLE_FRAGMENT);
  } catch (e) {
    rzpDots = null;
  }
  if (!rzpDots) return;
  rzpReduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  rzpCoarsePointer = !!(
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
    (navigator.maxTouchPoints || 0) > 0
  );
  try {
    rzpProbe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  } catch (e) {
    rzpProbe = null;
  }
  rzpHoverFactor = rzpCoarsePointer ? RZP_MOBILE_HOVER_FACTOR : RZP_HOVER_FACTOR;
  if (rzpSettings.intro && !rzpReduce) rzpState.reveal = 0;
  rzpInitBuffers();
  rzpResolveCount();
  (document.body || document.documentElement).appendChild(rzpCanvas);
  rzpWireEvents();
  rzpResizeCanvas();
  rzpWakeLoop();
}

rzpInitBackground();
