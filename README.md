# Risk Zoo

A portfolio holdings management and risk analytics system. / 投资组合持仓管理与风险分析系统。

[![Site](https://img.shields.io/badge/site-risk--zoo.pages.dev-0d0f14?style=flat-square&logo=cloudflare)](https://risk-zoo.pages.dev/) [![Source](https://img.shields.io/badge/source-portfolio--web-181717?style=flat-square&logo=github)](https://github.com/bnycx/portfolio-web) [![Docs](https://img.shields.io/badge/docs-docs%2FREADME.md-0b7285?style=flat-square)](https://github.com/bnycx/portfolio-web/blob/main/docs/README.md) [![Stack](https://img.shields.io/badge/stack-HTML%20%7C%20JS%20%7C%20D3.js-3178c6?style=flat-square)](https://d3js.org/)

## Live Demo / 在线入口

- **Project site**: https://risk-zoo.pages.dev/ · This repository's GitHub Pages URL is a redirect page to the project site.
- **项目主页**：https://risk-zoo.pages.dev/
- 本仓库的 GitHub Pages 地址 https://bnycx.github.io/risk-zoo/ 是跳转页，访问后直接进入上面的项目主页。

## Overview / 项目概览

**English** — Risk Zoo · Portfolio Lab · **Portfolio Analytics & Optimization**. Analyze portfolios. Understand risks. Compare strategies. See how a portfolio is structured, which holdings show greater downside and tail risk, and how different optimization methods reshape the allocation.

**中文** — Risk Zoo · Portfolio Lab · **投资组合分析与优化**。分析投资组合，理解各类风险，比较配置策略。了解组合如何构成、哪些持仓表现出更高的下行与尾部风险，以及不同优化方法如何改变资产配置。

## At a Glance / 一眼看懂

| English | 中文 |
|---|---|
| 3 Analytical Views | 3 个分析视角 |
| 10 Risk Dimensions | 10 项风险维度 |
| 5 Optimization Strategies | 5 类优化策略 |
| 7 Candidate Allocations | 7 组候选配置 |
| Up to 10 Years of History | 最长 10 年历史数据 |

> Terminology: five formal optimizers — Classic MV, Factor MV, NCO, Risk Parity, HRP. "7" denotes seven candidate allocations (seven optimizer run entries in the workpaper); it does not denote a seven-optimizer set. The efficient frontier is a visualization, not an additional optimizer category.
> 口径：5 类正式优化器为 Classic MV、Factor MV、NCO、Risk Parity、HRP；「7」指 7 组候选配置（计算底稿含 7 个 optimizer run entries），并非七类优化器；有效前沿属于可视化结果，不是一类独立的优化方法。

## Efficient Frontier (Illustrative) / 有效前沿示意图

| English (illustrative, not live market data) | 中文（示意图，非实时市场数据） |
|---|---|
| <img src="assets/hero-frontier.en.svg" alt="Illustrative efficient frontier, not live market data" width="480"> | <img src="assets/hero-frontier.zh.svg" alt="有效前沿示意图，非实时市场数据" width="480"> |

> Figure 1：Illustrative risk–return space: volatility on the horizontal axis, expected return on the vertical axis, both indicative. Shows candidate portfolios, the efficient frontier, the inefficient boundary, the maximum Sharpe portfolio, and the current portfolio. **Schematic illustration, not a live market calculation.** Exported from the project's landing-page rendering logic, not redrawn.
> 图 1：组合风险收益空间示意——横轴为波动率、纵轴为预期收益率，两者均为示意表达；图中含候选组合散点、有效前沿、低效边界、最大夏普组合与当前组合。**示意图，非实时市场数据**。图片从项目欢迎页的渲染逻辑同源导出，未重新绘制。

## Core Capabilities / 三大能力

| English | 中文 |
|---|---|
| **Portfolio Analysis** — Review portfolio value, asset weights, and distribution across holdings, listing markets, sectors, and look-through exposures. | **组合分析** — 查看组合市值、资产权重，以及按持仓、上市市场、行业和穿透标的呈现的资产分布。 |
| **Risk Analysis** — Compare volatility, downside deviation, VaR, CVaR, and historical drawdowns across individual assets. | **风险分析** — 比较各项资产的波动率、下行波动率、VaR、CVaR 和历史回撤。 |
| **Portfolio Optimization** — Compare five optimization strategies and seven candidate allocations by expected return and model risk. | **组合优化** — 从预期收益与模型风险两个维度，比较五类优化策略生成的七组候选配置。 |

```mermaid
flowchart TB
  R["Risk Zoo · Portfolio Lab"]
  subgraph C1["Portfolio Analysis / 组合分析"]
    A1["Value / 组合市值"] --- A2["Weights / 资产权重"] --- A3["Distribution: holdings · markets · sectors · look-through / 分布"]
  end
  subgraph C2["Risk Analysis / 风险分析"]
    B1["Volatility / 波动率"] --- B2["Downside deviation / 下行波动率"] --- B3["VaR"] --- B4["CVaR"] --- B5["Drawdown / 历史回撤"]
  end
  subgraph C3["Portfolio Optimization / 组合优化"]
    D1["5 strategies / 5 类策略"] --- D2["7 allocations / 7 组配置"] --- D3["Expected return × model risk / 预期收益 × 模型风险"] --- D4["Efficient Frontier (visualization) / 有效前沿（可视化）"]
  end
  R --> C1
  R --> C2
  R --> C3
```

> Figure 2：Capability map; terminology follows the source project's `docs/`. / 图 2：三大能力地图。口径以原项目 `docs/` 为准。

## Get Started in Three Steps / 三步上手

| Step / 步骤 | English | 中文 |
|---|---|---|
| 01 | **Enter Holdings** — Enter tickers, shares, virtual holdings, and representative-asset links. | **输入持仓** — 输入证券代码、股数、虚拟持仓和代理关系。 |
| 02 | **Run the Analysis** — Review portfolio value, asset-level risk, and candidate allocations. | **运行分析** — 查看组合市值、单项资产风险和候选配置。 |
| 03 | **Compare Results** — Compare asset distribution, risk measures, and optimization strategies. | **比较结果** — 比较资产分布、风险指标和优化策略。 |

The landing page offers three entry points: **Analyze My Portfolio** and **Enter my holdings** lead to the holdings input; **View Sample Portfolio** opens pre-filled example results.

欢迎页的三个入口：**分析我的组合 / Analyze My Portfolio** 与 **开始配置组合 / Enter my holdings** 进入持仓输入区；**查看示例组合 / View Sample Portfolio** 打开已预填的示例分析结果。

```mermaid
flowchart TB
  IN["01 Enter portfolio information<br/>Tickers · shares · virtual holdings · links / 输入组合信息"]

  subgraph S2["02 Enter three modules / 进入三个模块"]
    direction LR
    M1["Portfolio Analysis<br/>组合分析"]
    M2["Risk Analysis<br/>风险分析"]
    M3["Portfolio Optimization<br/>组合优化"]
  end

  subgraph S3["03 Compare and analyze within each module / 在三个模块内比较分析"]
    direction LR
    C1["Compare value · weights · distribution<br/>比较市值 · 权重 · 分布"]
    C2["Compare volatility · VaR · CVaR · drawdown<br/>比较波动率 · VaR · CVaR · 回撤"]
    C3["Compare five strategies · seven allocations<br/>比较五类策略 · 七组配置"]
  end

  IN --> M1 & M2 & M3
  M1 --> C1
  M2 --> C2
  M3 --> C3
```

> Figure 3：1 → 3 → 3 flow: enter portfolio information, open the three modules, then compare within each. / 图 3：1-3-3 结构——输入组合信息、进入三个模块、在模块内比较分析。

## Features & Data Flow / 功能与数据流

| English | 中文 |
|---|---|
| Holdings — enter and save positions (persisted for signed-in users; sample state for guests) | 持仓管理 — 录入与保存持仓（登录用户持久化，游客为示例状态） |
| Current valuation — market value and distribution from live quotes and FX rates | 当前估值 — 按真实行情与汇率计算持仓市值与分布 |
| Risk analysis — daily risk metrics and VIX upside scenarios from the 10-year history cache | 风险分析 — 基于 10 年历史缓存的日频风险指标与 VIX 上行冲击 |
| Optimization — optimizer results, weights, risk contribution, and efficient frontier | 组合优化 — 多优化器结果、权重表、风险贡献与有效前沿 |
| Workpaper — previewable, copyable, downloadable, and recoverable after refresh | 计算底稿 — 可预览、复制、下载，刷新后可恢复 |
| NAV history — portfolio value curve for signed-in users | 历史净值 — 登录用户的组合总市值曲线 |
| AI Q&A — ask questions about the current results | AI 提问 — 针对当前结果提问 |
| Admin console — separate read-only operations dashboard | 管理员后台 — 独立入口，只读运营摘要 |

After holdings are entered, the three modules run as **independent, parallel paths** with their own endpoints, triggers, and outputs — not as a serial chain.

输入持仓后，三个模块是**并列的三条独立路径**，各有自己的端点、触发按钮与输出，不是串行链。

```mermaid
flowchart TB
  IN["Holdings input / 持仓输入"]

  IN --> V1["1 Valuation / 估值<br/>/api/portfolio-value"]
  V1 --> V2["Live quotes + FX / 行情与汇率"]
  V2 --> V3["Asset rows / 资产级估值"]
  V3 --> V4["Snapshot: value · weights · distribution<br/>市值 · 权重 · 分布"]

  IN --> K1["2 Risk / 风险<br/>/api/risk-analysis"]
  K1 --> K2["10-year history cache / 历史缓存"]
  K2 --> K3["Daily metrics + VIX upside / 日频指标 · VIX 上行"]
  K3 --> K4["Volatility · downside · VaR · CVaR · drawdown<br/>波动率 · 下行波动率 · VaR · CVaR · 回撤"]

  IN --> O1["3 Optimization / 优化<br/>/api/optimize"]
  O1 --> O2["10-year history cache / 历史缓存"]
  O2 --> O3["5 optimizers / 5 类优化器"]
  O3 --> O4["7 allocations · weights · risk contribution<br/>7 组配置 · 权重 · 风险贡献"]
  O4 --> O5["Efficient Frontier (visualization only) / 有效前沿（仅可视化）"]
  O4 --> O6["Workpaper / 计算底稿"]
```

> Figure 4：Three parallel data paths — valuation, risk, optimization from left to right — each with its own endpoint and trigger; the efficient frontier is a visualization produced by optimization, not a separate optimizer. / 图 4：三条并列数据流，从左到右依次为估值、风险、优化，各有独立端点与触发；有效前沿是优化产生的可视化，不是独立优化器。

## About This Repository / 关于本仓库

**English** — The GitHub Pages entry (`index.html` + `assets/`) is still a redirect page to the project site. The **online website's** source, configuration, data, and formal development documentation live in [portfolio-web](https://github.com/bnycx/portfolio-web), with `docs/README.md` as the documentation entry point; authoritative terminology and contracts follow that project's `docs/`. In addition, this repository now contains the **open-source offline edition** — a standalone Python calculation core and an offline HTML report generator (see "Open Source Offline Edition" below). The two must not be confused: this repository's Python code is an offline re-implementation of the website's published math, not the website's server source.

**中文** — GitHub Pages 入口（`index.html` + `assets/`）仍是跳转到项目主页的页面。**在线网站**的源码、配置、数据与正式开发文档在 [portfolio-web](https://github.com/bnycx/portfolio-web)，正式文档入口为该仓库的 `docs/README.md`；对外口径与正式契约以该项目 `docs/` 为准。此外，本仓库现在包含**开源离线版**——一套可独立运行的 Python 计算核心与离线 HTML 报告生成器（见下方「开源离线版」）。二者不可混同：本仓库的 Python 代码是对网站公开数学口径的离线复现，不是网站服务端源码。本仓库不为在线网站维护第二套文档体系。

## Open Source Offline Edition / 开源离线版

**English** — This repository also ships a standalone offline edition: edit your holdings in a Markdown table (`portfolio.md`), run Python locally to compute all three analyses, then open a single self-contained HTML report by double-clicking it. It is the **offline report version of the website's guest pages**, not a local copy of the website, not a signed-in user workbench, and not a full website clone. No local server, no open port, no Firebase, no API key, and no request quota are involved — local computation is unlimited. The generated `report.html` is a **read-only report**: it only displays results already computed by Python and performs no calculation in the browser. The sign-in entry simply directs you to the official website; none of the signed-in-only capabilities (override, stock baskets, proxy/representative securities, virtual holdings, multi-portfolio management, draft management, account persistence) are supported offline.

**中文** — 本仓库另提供一套**开源离线版**：在 Markdown 表格（`portfolio.md`）中编辑持仓，在本地运行 Python 计算三大分析，然后双击打开一个自包含的 HTML 报告。它是**网站游客页面的离线报告版本**，不是本地网站，不是登录用户工作台，也不是完整网站复制品。无需本地服务器、无需开放端口、无需 Firebase 或 API Key，本地计算不限制次数。生成的 `report.html` 是**只读报告**：只展示 Python 已算好的结果，浏览器内不做任何计算。登录入口仅引导至正式网站；不支持任何登录用户专属高级功能（收益调整 override、个股篮子、代理/代表证券、虚拟持仓、多组合管理、Draft 管理、账户持久化）。

### Requirements / 环境要求

- Python 3.13（开发与验证环境；其他 3.10+ 版本未逐一验证）
- 联网仅用于首次下载行情 / 汇率（yfinance）与安装依赖；报告生成后离线可看

### Install / 安装

```bash
pip install -r requirements.txt
```

依赖版本与在线网站数学层逐字对齐，不升级任何数学计算库。

### Run / 运行

```bash
# 1. 编辑 portfolio.md 中的 Markdown 表格（表格外的说明文字会被忽略）：
#    | ticker | shares |
#    | --- | --- |
#    | GLD | 100 |
#    | QQQ | 200 |
#    | VTI | 150 |
#    | TLT | 120 |
#    | HYG | 300 |
#    | EEM | 400 |
#    | IWM | 250 |
#    | DBC | 500 |

python run_analysis.py    # → results.json（Portfolio Analysis + Risk Analysis + Optimization）
python build_report.py    # → report.html（内嵌 results.json 与静态示例数据）
```

输入为 `portfolio.md` 中的 Markdown 表格：必须含 `ticker` 与 `shares` 两列表头，
数据行每行一个持仓；ticker 自动规范化，重复 ticker 的 shares 累加合并。
如需改用 CSV，把文件命名为 `portfolio.csv` 并传入 `python run_analysis.py portfolio.csv` 即可兼容。

然后**双击 `report.html`** 用浏览器打开（`file://` 即可，无需 HTTP 服务器）。

### View results / 查看结果

- 欢迎页两个按钮：**View My Portfolio Results（查看我的组合结果）** 展示 `results.json` 的真实计算结果；**View Example Portfolio Results（查看示例组合结果）** 展示内置示例组合。二者可双向切换，三个分析模块同步更新，互不污染。
- 页面右上角可切换 **中 / EN**，使用网站原生 i18n 机制。
- 登录 / 注册入口点击后打开正式网站 https://risk-zoo.pages.dev/ 。

### Tests / 测试

```bash
python -m unittest discover -s tests -p 'test_*.py'
```

数学验证不依赖网站仓库即可运行；与网站源码的逐值对照属开发者可选——设置环境变量
`RISK_ZOO_SITE_WEB` 指向 `portfolio-web` 仓库后才执行，未配置时明确跳过而非冒充通过。

### Data sources & limits / 数据来源与限制

行情与汇率来自 yfinance（USD 中枢换算），历史窗口最长 10 年、月度共同样本 120，
无风险利率 3% 年化、252 交易日；数学口径与在线网站一致。`portfolio.md` 中是**公开示例组合**
（GLD / QQQ / VTI / TLT / HYG / EEM / IWM / DBC，与在线网站游客示例一致），
不是任何真实用户的私人持仓。`results.json` 与 `report.html`
是运行产物，已加入 `.gitignore`，不应作为示例提交；若需示例，请使用明确的公开组合。

### License & third-party / 许可证与第三方声明

Risk Zoo 自有代码采用 **BSD-3-Clause**（见 `LICENSE`）。第三方组件（React Bits / Particles：
MIT + Commons Clause v1.0；D3 v7.9.2：ISC）不适用该许可证，详见 `THIRD_PARTY_NOTICES.md`。
通过 pip 安装的依赖仅作运行使用，本仓库未复制其源码。

### Difference from the online site / 与在线网站的区别

在线网站（https://risk-zoo.pages.dev/ ）提供登录用户能力（持仓持久化、NAV 历史、收益调整、
个股篮子、代理关系、计算底稿、AI 提问、管理员后台等），由服务端与 Firebase 支撑；
开源离线版只复现游客可见的三大分析为本地报告，不连接任何后端，也不实现上述登录专属功能。
术语与正式契约以 [portfolio-web](https://github.com/bnycx/portfolio-web) 的 `docs/` 为准。

## Disclaimer / 免责声明

**English** — For reference only. Quotes and FX rates come from external sources and may be delayed or unavailable due to caching or upstream limits. Guests see a sample state, not real results of any account, and nothing here constitutes investment advice. All charts are schematic illustrations, not live market data.

**中文** — 仅供参考。行情与汇率来自外部数据源，可能因缓存或上游限制出现延迟或缺失。游客看到的是示例状态，不是任何账户的真实结果，也不构成投资建议。所有图表均为示意图，非实时市场数据。

---

*Risk Zoo · Portfolio Lab — For reference only / 仅供参考*
