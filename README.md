# Risk Zoo

**One Risk Zoo brand, two ways to use it.** Risk Zoo helps you analyze portfolios, understand risks, and compare strategies under one consistent product definition. This repository provides an open-source, locally run analysis tool: enter your holdings and generate an interactive HTML report. The official website offers a no-install online experience, account management, and additional advanced features.

**Official website:** https://risk-zoo.pages.dev/

[English](#english) | [简体中文](#zh-cn)

[![Site](https://img.shields.io/badge/site-risk--zoo.pages.dev-0d0f14?style=flat-square&logo=cloudflare)](https://risk-zoo.pages.dev/) [![Source](https://img.shields.io/badge/source-bnycx%2Frisk--zoo-181717?style=flat-square&logo=github)](https://github.com/bnycx/risk-zoo) [![License](https://img.shields.io/badge/license-BSD--3--Clause-0b7285?style=flat-square)](LICENSE) [![Stack](https://img.shields.io/badge/stack-Python%20%7C%20HTML%20%7C%20D3.js-3178c6?style=flat-square)](https://d3js.org/)

---

<a id="english"></a>

## 1. Overview

Risk Zoo is a portfolio analysis and optimization brand built around three connected capabilities: Portfolio Analysis, Risk Analysis, and Portfolio Optimization. It helps you see how a portfolio is structured, which holdings carry greater downside and tail risk, and how different optimization methods reshape the allocation — so you can compare strategies on the same set of facts.

The brand is available in two forms. This repository contains an open-source tool that runs locally: you edit your holdings, run two Python commands, and get a self-contained interactive HTML report you can open in any browser. The official website at https://risk-zoo.pages.dev/ provides a more convenient online experience, with account management, portfolio persistence, and additional advanced settings, so you can keep using Risk Zoo without installing anything locally.

Neither experience constitutes investment advice. See *Methodology & Limitations*.

## 2. At a Glance

<div align="center">

<table align="center">
  <thead>
    <tr><th align="center">Key Highlight</th><th align="center">Details</th></tr>
  </thead>
  <tbody>
    <tr><td align="center"><strong>3 Analytical Views</strong></td><td align="center">Portfolio Analysis, Risk Analysis, and Portfolio Optimization.</td></tr>
    <tr><td align="center"><strong>10 Risk Dimensions</strong></td><td align="center">Includes volatility, downside risk, VaR, CVaR, drawdown, and other risk measures.</td></tr>
    <tr><td align="center"><strong>5 Optimization Strategies</strong></td><td align="center">Classic MV, Factor MV, NCO, Risk Parity, and HRP.</td></tr>
    <tr><td align="center"><strong>7 Candidate Allocations</strong></td><td align="center">Seven candidate portfolios produced across the five optimization approaches.</td></tr>
    <tr><td align="center"><strong>Up to 10 Years of History</strong></td><td align="center">Historical market data used for portfolio analysis and risk estimation.</td></tr>
  </tbody>
</table>

</div>

> Terminology: five formal optimizers — Classic MV, Factor MV, NCO, Risk Parity, HRP. "7" denotes seven candidate allocations (seven optimizer run entries in the workpaper); it does not denote a seven-optimizer set. The efficient frontier is a visualization, not an additional optimizer category.

Efficient frontier — illustrative, not live market data:

<p align="center">
  <img src="assets/hero-frontier.en.svg" alt="Illustrative efficient frontier, not live market data" width="480">
</p>

> Figure 1: Illustrative risk–return space: volatility on the horizontal axis, expected return on the vertical axis, both indicative. Shows candidate portfolios, the efficient frontier, the inefficient boundary, the maximum Sharpe portfolio, and the current portfolio. **Schematic illustration, not a live market calculation.** Exported from the project's landing-page rendering logic, not redrawn.

## 3. Core Capabilities

- **Portfolio Analysis** — Review portfolio value, asset weights, and distribution across holdings, listing markets, sectors, and look-through exposures.
- **Risk Analysis** — Compare volatility, downside deviation, VaR, CVaR, and historical drawdowns across individual assets.
- **Portfolio Optimization** — Compare five optimization strategies and seven candidate allocations by expected return and model risk.

The three analyses run as **independent, parallel paths**: each has its own entry point, trigger, and output. Entering holdings does not chain them into a serial pipeline. The efficient frontier is a visualization produced by optimization, not a separate optimizer.

```mermaid
flowchart TB
  R["Risk Zoo · Portfolio Lab"]
  subgraph C1["Portfolio Analysis"]
    A1["Value"] --- A2["Weights"] --- A3["Distribution: holdings · markets · sectors · look-through"]
  end
  subgraph C2["Risk Analysis"]
    B1["Volatility"] --- B2["Downside deviation"] --- B3["VaR"] --- B4["CVaR"] --- B5["Drawdown"]
  end
  subgraph C3["Portfolio Optimization"]
    D1["5 strategies"] --- D2["7 allocations"] --- D3["Expected return × model risk"] --- D4["Efficient Frontier (visualization)"]
  end
  R --> C1
  R --> C2
  R --> C3
```

> Figure 2: Capability map; terminology follows the Risk Zoo product definition.

## 4. Open-Source Edition

This repository ships a standalone analysis tool that runs locally. Edit your holdings in a Markdown table (`portfolio.md`), run Python to compute all three analyses, then open a single self-contained HTML report in your browser.

What it is:

- Local computation from your own holdings — no account, no server, no open port, no API key, and no request quota.
- A **static interactive report**: `report.html` displays results already computed by Python and performs no recalculation in the browser.
- Bilingual: the report supports English / 简体中文 switching through the site's native i18n mechanism.
- Two result views: **View My Portfolio Results** shows your computed `results.json`; **View Example Portfolio Results** shows the built-in public sample portfolio. Switching between them updates all three modules together without mixing data.

What it is not:

- Not the website source, and not a local copy of the website.
- No online account system and no signed-in-only capabilities — NAV history, return overrides, stock baskets, proxy/representative securities, virtual holdings, multi-portfolio management, and draft management all belong to Risk Zoo Web.

> The open-source edition is a complete local analysis tool, not a trial build of the website.

## 5. Getting Started

### Option 1: Install with an AI Agent (Recommended)

If you have an AI coding assistant, copy the entire block below and paste it to the assistant. It is written for someone who does not program: the assistant handles the technical setup, and the safety boundaries below apply to it.

```
Help me install and run Risk Zoo locally.

Repository:
https://github.com/bnycx/risk-zoo

I am not familiar with programming. Please handle
the technical setup and explain only what I need to do.

1. Read the repository README and inspect the actual
   project files before running commands.

2. Check my operating system and Python environment.
   Set up a compatible, isolated Python environment
   and install the required dependencies.

3. Download or clone the repository.

4. Show me how to edit portfolio.md with my own
   tickers and share quantities.

5. Run the actual project entry points:
   python run_analysis.py
   python build_report.py

6. Verify that results.json and report.html
   were generated successfully.

7. Show me how to open report.html locally
   in my browser.

Important:
- Do not modify the project's source code.
- Do not upload my portfolio data to an AI service.
- Do not deploy anything to the internet.
- Do not make unrelated system changes.
- Ask before installing system-level software.
- If something fails, explain the problem instead
  of silently changing the project's behavior.
```

### Option 2: Manual Installation

No Git installation is required. The commands below use the files in this repository only. Python 3.13 is the development and verification environment; other 3.10+ versions have not been verified one by one.

**1. Get the project**

In GitHub, open **Code → Download ZIP**, then unzip the file into a local folder (for example, `risk-zoo-main`). Do not install Git first — it is not needed.

**2. Open a command line**

- macOS: open **Terminal** (终端)
- Windows: open **PowerShell** or **Windows Terminal**
- Linux: open **Terminal**

A Terminal or PowerShell is a program that operates your computer by text commands. You only need to copy a command, paste it, and press Enter.

**3. Go to the project folder**

Type `cd ` (with a trailing space), then drag the unzipped `risk-zoo-main` folder into the window and press Enter. Or type the path yourself, for example:

macOS / Linux (bash):
```bash
cd ~/Downloads/risk-zoo-main
```

Windows (PowerShell):
```powershell
cd "$HOME\Downloads\risk-zoo-main"
```

Use the folder name produced by your own unzip operation if it differs. All later commands assume you are in that folder.

**4. Check the Python version**

macOS / Linux (bash):
```bash
python3 --version
```

Windows (PowerShell):
```powershell
py -3.13 --version
```

You need Python 3.13 for the verified setup. If it is not installed, install Python 3.13 before continuing (this is a system-level installation, so do it yourself or ask your AI assistant first).

**5. Create an isolated Python environment**

This keeps Risk Zoo's dependencies separate from the rest of your computer.

macOS / Linux (bash):
```bash
python3 -m venv .venv
```

Windows (PowerShell):
```powershell
py -3.13 -m venv .venv
```

**6. Install the dependencies**

The commands below call the Python inside `.venv` directly, so no environment activation is needed and Windows PowerShell execution-policy issues are avoided.

macOS / Linux (bash):
```bash
.venv/bin/python -m pip install -r requirements.txt
```

Windows (PowerShell):
```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

`requirements.txt` is the dependency list — it is **not** a Risk Zoo installer package. Risk Zoo is not published on PyPI; you are running the copy you downloaded from GitHub. Dependency versions are aligned with the website's mathematical layer; no math library is upgraded.

**7. Edit `portfolio.md`**

Open `portfolio.md` in a text editor and replace the `ticker` and `shares` values in the Markdown table with your own holdings. Text outside the table is ignored, so you can keep notes there.

```
| ticker | shares |
| --- | --- |
| GLD | 100 |
| QQQ | 500 |
| VTI | 150 |
| TLT | 120 |
| HYG | 300 |
| EEM | 400 |
| IWM | 250 |
| DBC | 500 |
```

**8. Run the analysis and build the report**

macOS / Linux (bash):
```bash
.venv/bin/python run_analysis.py
.venv/bin/python build_report.py
```

Windows (PowerShell):
```powershell
.\.venv\Scripts\python.exe run_analysis.py
.\.venv\Scripts\python.exe build_report.py
```

`run_analysis.py` writes `results.json`; `build_report.py` writes `report.html`. Network access is needed only to install dependencies and download market data (yfinance).

**9. Open the report**

Double-click `report.html` to open it in your browser. No local HTTP server is needed.

**Using the report**

- The landing page offers two buttons: **View My Portfolio Results** (your computed results) and **View Example Portfolio Results** (the built-in public sample). All three modules update together when you switch.
- Use the **中文 / EN** control in the top-right corner to switch language.
- Sign-in / sign-up links open the official website at https://risk-zoo.pages.dev/.
- The holdings tab and the three Calculate buttons are view-only in the offline report; they show a short notice rather than triggering a calculation.

**Tests**

```bash
python -m unittest discover -s tests -p 'test_*.py'
```

Run this with the Python from your environment. Math verification runs without the website repository. The optional line-by-line comparison against website source runs only when `RISK_ZOO_SITE_WEB` points to the `portfolio-web` checkout; otherwise it is explicitly skipped rather than reported as passing.

### What You'll Get

After running the two commands you will have:

- `results.json` — structured analysis data covering Portfolio Analysis, Risk Analysis, and Optimization.
- `report.html` — an interactive report you can open offline with a double-click.

The report includes Portfolio Analysis, Risk Analysis, Portfolio Optimization, Chinese / English switching, and switching between your portfolio and the example portfolio. Changing your holdings requires re-running the commands: the HTML itself does not perform any new financial calculation.

All images below are captured from the open-source report generated from the public example portfolio in `portfolio.md`.

**Portfolio Analysis — holdings allocation**

<img src="assets/report-portfolio-analysis.png" alt="Open-source Risk Zoo report, Portfolio Analysis tab showing holdings allocation treemap for the public example portfolio" width="900">

**Risk Analysis — daily risk metrics**

<img src="assets/report-risk-analysis.png" alt="Open-source Risk Zoo report, Risk Analysis tab showing volatility, VaR, CVaR, drawdown and other daily risk metrics for the public example portfolio" width="900">

**Portfolio Optimization — efficient frontier**

<img src="assets/report-optimization.png" alt="Open-source Risk Zoo report, Portfolio Optimization tab showing the efficient frontier with candidate allocations and legend" width="900">

## 6. Risk Zoo Web

The hosted experience is at **https://risk-zoo.pages.dev/**. It requires no local installation and provides a more convenient way to keep using Risk Zoo over time.

Website capabilities (not part of the open-source edition):

- Holdings entry and save with account persistence
- Current valuation from live quotes and FX rates
- Risk analysis with VIX upside scenarios over a cached 10-year history
- Optimization with optimizer results, weights, risk contribution, and efficient frontier
- Workpaper — previewable, copyable, downloadable, and recoverable after refresh
- NAV history — portfolio value curve for signed-in users
- AI Q&A — ask questions about the current results
- Admin console — a separate read-only operations dashboard

The three website analyses are independent parallel paths with their own endpoints and triggers (`/api/portfolio-value`, `/api/risk-analysis`, `/api/optimize`). These endpoints belong to the website only; the open-source edition calls no HTTP API.

> Website-only features are listed here for context. They are not capabilities of the open-source tool.

## 7. Methodology & Limitations

Market prices and FX rates come from yfinance with USD-hub conversion. The history window is up to 10 years with a 120-month common sample; the risk-free rate is 3% annualized and there are 252 trading days per year. The open-source edition downloads data at run time and recomputes locally — it has no history cache and no database.

`portfolio.md` contains a **public sample portfolio** (GLD / QQQ / VTI / TLT / HYG / EEM / IWM / DBC, matching the website's guest sample), not any real user's private holdings. `results.json` and `report.html` are generated artifacts, ignored by Git, and should not be committed as examples.

Terminology and authoritative contracts follow the published definitions on the [Risk Zoo website](https://risk-zoo.pages.dev/). This repository's Python code is an offline re-implementation of the website's published math, not the website's server source.

## 8. License & Disclaimer

Risk Zoo's own code is licensed under **BSD-3-Clause** (see `LICENSE`). Third-party components are not covered by that license: React Bits / Particles (MIT + Commons Clause v1.0) and D3 v7.9.2 (ISC); see `THIRD_PARTY_NOTICES.md`. Dependencies installed via pip are used at runtime only; their source is not copied into this repository.

**Disclaimer** — For reference only. Quotes and FX rates come from external sources and may be delayed or unavailable due to caching or upstream limits. Guests of the website see a sample state, not the real results of any account; the offline report shows only results computed locally from the input holdings. Nothing here constitutes investment advice. All charts are schematic illustrations, not live market data.

---

<a id="zh-cn"></a>

## 1. 项目概览

Risk Zoo 是一个投资组合分析与优化品牌，围绕组合分析、风险分析与组合优化三项相互衔接的能力，帮助你分析投资组合、理解风险并比较策略。它让你看到组合如何构成、哪些持仓承担更高的下行与尾部风险，以及不同的优化方法如何改变资产配置——在同一套事实基础上比较策略。

品牌提供两种使用方式。本仓库包含一套本地运行的开源工具：编辑持仓、运行两条 Python 命令，即可得到一份可用浏览器直接打开的自包含交互式 HTML 报告。正式网站 https://risk-zoo.pages.dev/ 提供无需本地安装的在线体验，包含账户管理、组合持久化与额外高级设置，便于持续使用 Risk Zoo。

两种体验均不构成投资建议。详见「计算方法与局限」。

## 2. 核心亮点

<div align="center">

<table align="center">
  <thead>
    <tr><th align="center">核心亮点</th><th align="center">具体说明</th></tr>
  </thead>
  <tbody>
    <tr><td align="center"><strong>3 个分析视图</strong></td><td align="center">投资组合分析、风险分析与投资组合优化。</td></tr>
    <tr><td align="center"><strong>10 个风险维度</strong></td><td align="center">涵盖波动率、下行风险、VaR、CVaR、回撤等风险指标。</td></tr>
    <tr><td align="center"><strong>5 类优化策略</strong></td><td align="center">经典均值方差、因子均值方差、NCO、风险平价与 HRP。</td></tr>
    <tr><td align="center"><strong>7 组候选配置</strong></td><td align="center">通过五类优化方法生成七组候选投资组合。</td></tr>
    <tr><td align="center"><strong>最长 10 年历史数据</strong></td><td align="center">使用历史市场数据进行投资组合分析与风险估计。</td></tr>
  </tbody>
</table>

</div>

> 口径：5 类正式优化器为 Classic MV、Factor MV、NCO、Risk Parity、HRP；「7」指 7 组候选配置（计算底稿含 7 个 optimizer run entries），并非七类优化器；有效前沿属于可视化结果，不是一类独立的优化方法。

有效前沿示意图，非实时市场数据：

<p align="center">
  <img src="assets/hero-frontier.zh.svg" alt="有效前沿示意图，非实时市场数据" width="480">
</p>

> 图 1：组合风险收益空间示意——横轴为波动率、纵轴为预期收益率，两者均为示意表达；图中含候选组合散点、有效前沿、低效边界、最大夏普组合与当前组合。**示意图，非实时市场数据**。图片从项目欢迎页的渲染逻辑同源导出，未重新绘制。

## 3. 核心功能

- **组合分析（Portfolio Analysis）**——查看组合市值、资产权重，以及按持仓、上市市场、行业和穿透标的呈现的资产分布。
- **风险分析（Risk Analysis）**——比较各项资产的波动率、下行波动率、VaR、CVaR 和历史回撤。
- **组合优化（Portfolio Optimization）**——从预期收益与模型风险两个维度，比较五类优化策略生成的七组候选配置。

三项分析是**并列的三条独立路径**，各有自己的入口、触发与输出；输入持仓不会把它们串成一条链。有效前沿是优化产生的可视化结果，不是独立的优化器。

```mermaid
flowchart TB
  R["Risk Zoo · Portfolio Lab"]
  subgraph C1["组合分析"]
    A1["组合市值"] --- A2["资产权重"] --- A3["分布：持仓 · 上市市场 · 行业 · 穿透标的"]
  end
  subgraph C2["风险分析"]
    B1["波动率"] --- B2["下行波动率"] --- B3["VaR"] --- B4["CVaR"] --- B5["历史回撤"]
  end
  subgraph C3["组合优化"]
    D1["5 类策略"] --- D2["7 组配置"] --- D3["预期收益 × 模型风险"] --- D4["有效前沿（可视化）"]
  end
  R --> C1
  R --> C2
  R --> C3
```

> 图 2：三大能力地图。口径以 Risk Zoo 产品介绍为准。

## 4. 开源版本

本仓库提供一套可独立运行、在本地执行的分析工具：在 Markdown 表格（`portfolio.md`）中编辑持仓，运行 Python 计算三大分析，然后在浏览器中打开一个自包含的 HTML 报告。

它是什么：

- 基于你自己的持仓做本地计算——无需账户、无需服务器、无需开放端口、无需 API Key，也不受请求额度限制。
- 一份**静态交互式报告**：`report.html` 只展示 Python 已算好的结果，浏览器内不做任何重新计算。
- 双语：报告通过网站原生 i18n 机制支持中文 / EN 切换。
- 两种结果视图：**查看我的组合结果**展示你计算出的 `results.json`；**查看示例组合结果**展示内置的公开示例组合。切换时三个模块同步更新，数据互不污染。

它不是：

- 不是网站源码，也不是网站的本地复制品。
- 不包含在线账户系统，也不支持登录用户专属能力——历史净值 NAV、收益调整 override、个股篮子、代理/代表证券、虚拟持仓、多组合管理与 Draft 管理均属于 Risk Zoo 正式网站。

> 开源版是一套完整的本地分析工具，不是正式网站的试用残缺版。

## 5. 快速开始

### 方式一：使用 AI Agent 安装（推荐）

如果你有 AI 编程助手，请复制下面整段代码框并粘贴给它。这段指令面向不熟悉编程的用户：由助手完成技术配置，并遵守其中的安全边界。

```
请帮我在本地安装并运行 Risk Zoo。

项目地址：
https://github.com/bnycx/risk-zoo

我不熟悉编程，请帮我完成技术配置，
只在需要我操作时用简单语言说明。

1. 先阅读仓库 README 和实际项目文件，
   确认当前安装与运行方式。

2. 检查我的操作系统和 Python 环境，
   配置兼容的独立 Python 环境，
   安装项目所需依赖。

3. 下载或克隆项目。

4. 指导我编辑 portfolio.md，
   填写自己的 ticker 和 shares。

5. 使用项目实际入口运行：
   python run_analysis.py
   python build_report.py

6. 验证 results.json 和 report.html
   已成功生成。

7. 告诉我如何在浏览器中直接打开
   本地 report.html。

限制：
- 不修改项目源码。
- 不将我的持仓数据上传至 AI 服务。
- 不部署到公网。
- 不执行与安装运行无关的系统操作。
- 安装系统级软件前先征得我的同意。
- 如遇错误，先解释原因，
  不得擅自改变项目原有行为。
```

### 方式二：手动安装

不需要先安装 Git。以下命令只使用本仓库中的文件。Python 3.13 是开发与验证环境；其他 3.10+ 版本未逐一验证。

**1. 获取项目**

在 GitHub 页面点击 **Code → Download ZIP**，把文件解压到本地目录（例如 `risk-zoo-main`）。不需要安装 Git。

**2. 打开命令行**

- macOS：打开「终端」（Terminal）
- Windows：打开 PowerShell 或 Windows Terminal
- Linux：打开终端（Terminal）

终端 / PowerShell 是通过输入文字命令操作电脑的程序。你只需要复制命令、粘贴、按 Enter。

**3. 进入项目目录**

输入 `cd `（末尾带一个空格），然后把解压出的 `risk-zoo-main` 文件夹拖进窗口，按 Enter。也可以直接输入路径，例如：

macOS / Linux（bash）：
```bash
cd ~/Downloads/risk-zoo-main
```

Windows（PowerShell）：
```powershell
cd "$HOME\Downloads\risk-zoo-main"
```

如果你的解压目录名不同，请用自己的目录名。后续命令均假设你已在该目录中。

**4. 检查 Python 版本**

macOS / Linux（bash）：
```bash
python3 --version
```

Windows（PowerShell）：
```powershell
py -3.13 --version
```

已验证的运行环境为 Python 3.13。如果尚未安装，请先安装 Python 3.13 再继续（这属于系统级安装，请自行完成或先征得你的 AI 助手同意）。

**5. 创建独立的 Python 环境**

这样可以把 Risk Zoo 的依赖与电脑上其他程序隔离开。

macOS / Linux（bash）：
```bash
python3 -m venv .venv
```

Windows（PowerShell）：
```powershell
py -3.13 -m venv .venv
```

**6. 安装依赖**

下面的命令直接调用 `.venv` 中的 Python，无需激活环境，也不会遇到 Windows PowerShell 的激活策略问题。

macOS / Linux（bash）：
```bash
.venv/bin/python -m pip install -r requirements.txt
```

Windows（PowerShell）：
```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

`requirements.txt` 是依赖清单，**不是** Risk Zoo 安装包；Risk Zoo 没有发布到 PyPI，你运行的是从 GitHub 下载的这份副本。依赖版本与在线网站数学层逐字对齐，不升级任何数学计算库。

**7. 编辑 `portfolio.md`**

用文本编辑器打开 `portfolio.md`，把 Markdown 表格中的 `ticker` 与 `shares` 改成你自己的持仓。表格外的文字会被忽略，可以保留备注。

```
| ticker | shares |
| --- | --- |
| GLD | 100 |
| QQQ | 500 |
| VTI | 150 |
| TLT | 120 |
| HYG | 300 |
| EEM | 400 |
| IWM | 250 |
| DBC | 500 |
```

**8. 运行分析并生成报告**

macOS / Linux（bash）：
```bash
.venv/bin/python run_analysis.py
.venv/bin/python build_report.py
```

Windows（PowerShell）：
```powershell
.\.venv\Scripts\python.exe run_analysis.py
.\.venv\Scripts\python.exe build_report.py
```

`run_analysis.py` 生成 `results.json`，`build_report.py` 生成 `report.html`。联网仅用于安装依赖与下载行情（yfinance）。

**9. 打开报告**

双击 `report.html`，即可用浏览器打开。无需启动本地 HTTP 服务器。

**使用报告**

- 欢迎页两个按钮：**查看我的组合结果**（你的计算结果）与**查看示例组合结果**（内置公开示例）。切换时三个模块同步更新。
- 右上角的 **中文 / EN** 控件可切换语言，使用网站原生 i18n 机制。
- 登录 / 注册入口打开正式网站 https://risk-zoo.pages.dev/ 。
- 离线报告中「组合信息」Tab 与三个计算按钮仅供查看，点击会给出简短提示，不会触发计算。

**测试**

```bash
python -m unittest discover -s tests -p 'test_*.py'
```

请用你所配置环境中的 Python 运行。数学验证不依赖网站仓库即可运行；与网站源码的逐值对照属开发者可选——设置环境变量 `RISK_ZOO_SITE_WEB` 指向 `portfolio-web` 仓库后才执行，未配置时明确跳过而非冒充通过。

### 运行后你将获得什么

运行上述两条命令后，你会得到：

- `results.json`：结构化分析数据，覆盖组合分析、风险分析与组合优化。
- `report.html`：可离线打开的交互式报告，双击即可用浏览器查看。

报告包含组合分析（Portfolio Analysis）、风险分析（Risk Analysis）、组合优化（Portfolio Optimization）、中英文切换，以及用户组合与示例组合之间的切换。修改持仓后需要重新运行计算；HTML 本身不执行新的金融计算。

以下截图均来自使用 `portfolio.md` 中公开示例组合生成的开源版报告。

**组合分析——持仓分布**

<img src="assets/report-portfolio-analysis.zh.png" alt="开源版 Risk Zoo 报告中文界面的组合分析 Tab，展示公开示例组合的持仓分布 Treemap" width="900">

**风险分析——日频风险指标**

<img src="assets/report-risk-analysis.zh.png" alt="开源版 Risk Zoo 报告中文界面的风险分析 Tab，展示公开示例组合的波动率、VaR、CVaR、最大回撤等日频风险指标" width="900">

**组合优化——有效前沿**

<img src="assets/report-optimization.zh.png" alt="开源版 Risk Zoo 报告中文界面的组合优化 Tab，展示有效前沿、候选配置及图例" width="900">

## 6. Risk Zoo 正式网站

正式网站入口：**https://risk-zoo.pages.dev/** 。无需本地安装，提供更便捷的持续使用体验。

正式网站能力（不属于开源版）：

- 持仓录入与保存，支持账户持久化
- 按真实行情与汇率计算当前估值
- 基于 10 年历史缓存的风险分析与 VIX 上行冲击
- 组合优化结果、权重、风险贡献与有效前沿
- 计算底稿——可预览、复制、下载，刷新后可恢复
- 历史净值（NAV）——登录用户的组合总市值曲线
- AI 提问——针对当前结果提问
- 管理员后台——独立入口，只读运营摘要

网站的三大分析是并列的三条独立路径，各有自己的端点与触发（`/api/portfolio-value`、`/api/risk-analysis`、`/api/optimize`）。这些端点仅属于网站；开源版不调用任何 HTTP API。

> 上述功能仅用于说明正式网站，不属于开源工具。

## 7. 计算方法与局限

行情与汇率来自 yfinance（USD 中枢换算），历史窗口最长 10 年、月度共同样本 120，无风险利率 3% 年化、252 交易日。开源版在运行时下载数据并在本地重算，不使用历史缓存，也不依赖数据库。`portfolio.md` 中是**公开示例组合**（GLD / QQQ / VTI / TLT / HYG / EEM / IWM / DBC，与在线网站游客示例一致），不是任何真实用户的私人持仓。`results.json` 与 `report.html` 是运行产物，已加入 `.gitignore`，不应作为示例提交。

术语与正式契约以 [Risk Zoo 正式网站](https://risk-zoo.pages.dev/) 的公开口径为准。本仓库的 Python 代码是对网站公开数学口径的离线复现，不是网站服务端源码。

## 8. 许可证与免责声明

Risk Zoo 自有代码采用 **BSD-3-Clause**（见 `LICENSE`）。第三方组件不适用该许可证：React Bits / Particles（MIT + Commons Clause v1.0）与 D3 v7.9.2（ISC），详见 `THIRD_PARTY_NOTICES.md`。通过 pip 安装的依赖仅作运行使用，本仓库未复制其源码。

**免责声明** — 仅供参考。行情与汇率来自外部数据源，可能因缓存或上游限制出现延迟或缺失。网站游客看到的是示例状态，不是任何账户的真实结果；离线报告只展示由输入持仓在本地算出的结果。以上均不构成投资建议。所有图表均为示意图，非实时市场数据。

---

*Risk Zoo · Portfolio Lab — For reference only / 仅供参考*
