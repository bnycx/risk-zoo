# Third-Party Notices / 第三方授权声明

本文件记录本仓库包含的第三方组件及其许可证义务。这些组件**不适用**仓库根目录的
BSD-3-Clause 许可证（该许可证仅覆盖 Risk Zoo 自有代码），须遵循下方各自的原始许可。

通过 pip 安装的第三方库（见 requirements.txt）仅作为运行依赖使用，本仓库**未复制其源码**，
各自遵循其原始许可证，不在本文件逐一展开。

## 1. React Bits — Particles

本仓库 `site_src/js/rz-particles.js` 是第三方派生组件，**不属于** Risk Zoo 自有代码，
**不归入**本仓库 BSD-3-Clause 授权；其版权与许可声明随该文件头部一同保留。

- 项目：React Bits
- 组件：Particles
- 作者：David Haz
- 上游仓库：https://github.com/DavidHDev/react-bits
- 组件页面：https://reactbits.dev/backgrounds/particles
- 源文件：`src/content/Backgrounds/Particles/Particles.jsx`
- 采用 Commit：`e12c22192ac7b4b452c5e2feb9b586d74765d696`（2026-10-19）
- 在本仓库的用途：离线报告欢迎页全屏粒子背景（Soft 参数正式版）
- 版权声明：Copyright (c) 2026 David Haz
- 许可证：MIT + Commons Clause License Condition v1.0

### 适配修改说明（相对上游采用版本）

1. 去 React 框架化：React 组件外壳改为零依赖经典脚本（离线报告非 React，不引入运行时/框架/依赖）；
2. 容器 `.particles-container`（position:relative）改为 position:fixed 全屏画布；
3. 移除未使用特性：connections 连线渲染、clickBurst 点击爆发、drift 漂移、lightMode、
   alphaParticles、非 circle 形状、repel/attract 悬停效果，及着色器内对应死分支与
   CPU 侧投影循环（无连线消费者时其输出无使用者）；
4. 保留路径的数学与参考实现一致（种子布局、bob 摆动、旋转矩阵、透视投影、
   twinkle / glow / parallax 语义）；
5. 新增站点规范：移动视口粒子数降级（200 → 110）、DPR 上限 2、
   prefers-reduced-motion 静态帧、页面隐藏暂停 / 恢复继续、pagehide 完整清理、
   WebGL2 不可用静默退出。

### 完整许可证原文（采用 Commit 时仓库根 LICENSE.md）

> MIT + Commons Clause License Condition v1.0
>
> Copyright (c) 2026 David Haz
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, and distribute the Software **as part of an application, website, or product**, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> ## Commons Clause Restriction
>
> You may use this Software, including for any commercial purpose, **so long as you do not sell, sublicense, or redistribute the components themselves-whether alone, in a bundle, or as a ported version.**
>
> The same restriction covers the React Bits tools (Background Studio, Texture Lab, Shape Magic, Center Stage, Sound Lab and any tools added later) and the sounds in the sound library. **You may not sell, sublicense, or redistribute the tools or the sounds themselves, or offer the tools or a substantially similar copy of them as a hosted service-whether alone, in a bundle, or as a ported version.**
>
> What you make with the tools is yours to use. You can use exported code, images, videos, and audio files in any personal or commercial application, website, or product, including paid ones. **You may not sell or redistribute the exports on their own, either individually or as the product itself, such as a sound, texture, background, or template pack.**
>
> ## No Warranty
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

### 义务摘要

- 允许：作为应用程序 / 网站 / 产品的一部分使用、复制、修改、合并、发布、分发，
  包括任何商业目的（本仓库将 Particles 作为离线报告背景使用即属此列）；
- 禁止：单独出售、再许可或再分发该组件本身或其移植版——无论单独、打包或移植形态；
- 要求：所有副本或实质性部分须包含上述版权声明与许可声明（本仓库已在
  `site_src/js/rz-particles.js` 头部保留，并在 `report.html` 内联时一并保留）。

## 2. D3 v7.9.2

本仓库 `site_src/vendor/d3/d3.v7.min.js` 是从 https://d3js.org/d3.v7.min.js 获取的
D3 v7.9.2 UMD 发行包，供离线报告在 `file://` 下渲染图表使用（不依赖 CDN）。

- 项目：D3 (Data-Driven Documents)
- 版本：v7.9.2（发行包头部：`// https://d3js.org v7.9.2 Copyright 2010-2026 Mike Bostock`）
- 上游：https://d3js.org/ · https://github.com/d3/d3
- 版权：Copyright 2010-2026 Mike Bostock
- 许可证：**ISC License**（不是 BSD-3-Clause；已核对 d3 官方仓库 LICENSE 原文）

### 完整许可证原文（d3 官方仓库 LICENSE，ISC）

> Copyright 2010-2026 Mike Bostock
>
> Permission to use, copy, modify, and/or distribute this software for any purpose
> with or without fee is hereby granted, provided that the above copyright notice
> and this permission notice appear in all copies.
>
> THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
> REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
> AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
> INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
> LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
> OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
> PERFORMANCE OF THIS SOFTWARE.

说明：d3 v7 是聚合发行包，其官方许可为 ISC；本仓库使用单一 UMD bundle，
该 bundle 头部保留 Mike Bostock 版权行。其构成模块的传递依赖不在本仓库复制源码，
由各自 npm 许可管理。

## 3. pip 运行依赖（仅声明，不复制源码）

requirements.txt 中的 skfolio / yfinance / pandas / numpy / scikit-learn / scipy /
clarabel / cvxpy 及其传递依赖均通过 pip 安装，本仓库未复制其库源码。它们各自遵循
原始许可证（例如 skfolio=BSD-3-Clause、yfinance=Apache-2.0、scipy/pandas=BSD-3-Clause、
scikit-learn/numpy=BSD-3-Clause 等，具体以各发行包为准）。安装即表示接受其各自许可。
