"""run_analysis.py — P3-A 最小统一运行入口。

portfolio.md（Markdown 表格输入，兼容 portfolio.csv）→ 一次 yfinance 下载 →
Portfolio Analysis + Risk Analysis + Optimization → results.json（可离线消费的结构化结果）。

设计约束：
  - 持仓行情只下载一次（build_market_data），同一份 closes 传给三个模块；
  - VIX（风险分析）与因子 ETF（优化）按网站口径各自下载，非持仓行情；
  - 三个模块结果完整嵌入，字段名/嵌套/单位对齐网站三个静态渲染入口；
  - 不生成 HTML、不写缓存/DB、不引入调度框架、不含任何游客示例数据。
"""

import json
import pathlib

from risk_zoo.portfolio_csv import parse_portfolio_csv
from risk_zoo.portfolio_md import md_to_csv_text
from risk_zoo.market_input import build_market_data
from risk_zoo.market_prices import download_closes, target_window
import risk_zoo.portfolio_analysis as portfolio_analysis
import risk_zoo.risk_analysis as risk_analysis
import risk_zoo.optimization_analysis as optimization_analysis

RESULTS_FILE = "results.json"
PORTFOLIO_FILE = "portfolio.md"
VIX_TICKER = "^VIX"


def _read_text(path):
    return pathlib.Path(path).read_text(encoding="utf-8-sig")


def _to_csv_text(text, path):
    """按扩展名分派输入：.md 走 Markdown 表格解析并规范化为 CSV 文本；
    其余（.csv 及测试临时文件）沿用原始 CSV 文本。下游计算模块只消费 CSV 文本。"""
    if str(path).lower().endswith(".md"):
        return md_to_csv_text(text)
    return text


def build_results(csv_path=PORTFOLIO_FILE, *, now=None, years=10,
                  yf_download=None, meta_fetcher=None, fx_fetcher=None):
    """执行完整三模块计算并返回 results.json 的 dict（不落盘）。

    注入参数用于确定性测试；生产调用全部留空走真实 yfinance。
    csv_path 同时接受 Markdown 表格（.md）与 CSV（.csv）。
    """
    raw_text = _read_text(csv_path)
    csv_text = _to_csv_text(raw_text, csv_path)
    holdings = parse_portfolio_csv(csv_text)
    tickers = [h["ticker"] for h in holdings]

    # 1) 唯一一次持仓行情下载（holdings + currencies + fx + closes）
    md = build_market_data(
        csv_text, years=years, now=now, yf_download=yf_download,
        meta_fetcher=meta_fetcher, fx_fetcher=fx_fetcher, with_fx=True)
    closes = md["closes"]

    # 2) Portfolio Analysis（复用同一份 md，不重复下载）
    valuation = portfolio_analysis.analyze(csv_text, years=years, now=now,
                                           market_data=md)

    # 3) Risk Analysis（同一份 closes；VIX 按网站口径单独下载）
    vix_closes = None
    if yf_download is not None and VIX_TICKER not in closes.columns:
        start, end, _ = target_window(now=now, years=years)
        vix_closes = download_closes([VIX_TICKER], start, end, yf_download=yf_download)
    risk = risk_analysis.analyze_risk(tickers, closes, vix_closes=vix_closes, now=now)

    # 4) Optimization（同一份 closes；因子 ETF 按网站口径单独下载）
    from risk_zoo.optimization_factors import build_factor_returns
    factor_returns, _ = build_factor_returns(years=years, now=now,
                                             yf_download=yf_download)
    optimize = optimization_analysis.optimize(
        closes, factor_returns=factor_returns, now=now)
    # 前端 hrp-dendrogram.js:3/328 读 apiResult.hrp.hierarchy；
    # 把同次求解的 hierarchy 放进 hrp 卡片（顶层 hrp_hierarchy 保留为审计扩展）。
    if optimize.get("hrp_hierarchy") is not None:
        optimize["hrp"] = dict(optimize["hrp"])
        optimize["hrp"]["hierarchy"] = optimize["hrp_hierarchy"]

    # 5) current_portfolio_analysis：当前组合 marker（P2-B1 权威口径），
    #    与优化一起供前端 frontier marker / 指标区读取（网站 optimization 顶层字段）。
    cpa = _current_portfolio_analysis(valuation)

    return {
        "schema_version": "risk-zoo-oss-v1",
        "valuation": valuation,
        "risk": risk,
        "optimize": optimize,
        "current_portfolio_analysis": cpa,
        "source": _source_block(md, tickers, input_file=pathlib.Path(csv_path).name),
    }


def _current_portfolio_analysis(valuation):
    """从 Portfolio Analysis 的 history_outlook 生成前端 marker 所需字段。

    权威字段（optimization_endpoint.py:588-596）：status / expected_annual_return /
    model_variance / model_volatility / portfolio_coverage / common_months。
    history_outlook 已逐值对齐 compute_current_portfolio_outlook（P2-B1 验证）。
    """
    ol = valuation.get("history_outlook", {})
    keys = ("status", "expected_annual_return", "model_variance",
            "model_volatility", "portfolio_coverage", "common_months")
    return {k: ol.get(k) for k in keys}


def _source_block(md, tickers, input_file=PORTFOLIO_FILE):
    """数据来源与计算口径信息（不含任何示例/游客数据）。"""
    meta = md["meta"]
    fx = md["fx"] or {}
    return {
        "input_file": input_file,
        "tickers": list(tickers),
        "required_vintage": meta.get("required_vintage"),
        "as_of": meta.get("as_of"),
        "window": {
            "years": meta.get("years"),
            "start": meta.get("start"),
            "end_exclusive": meta.get("end"),
        },
        "failed_tickers": list(meta.get("failed_tickers", [])),
        "fx": {
            "source": fx.get("source"),
            "degraded": fx.get("degraded", False),
            "usd_hub": True,
        },
        "calculation": {
            "valuation_currency": "USD",
            "weight_unit": "percent",
            "risk_free_rate_annual": 0.03,
            "trading_days_per_year": 252,
            "optimizers": ["classic_mv", "factor_mv", "nco", "rp", "hrp"],
            "candidates": 7,
        },
        "data_source": "yfinance",
        "is_example": False,
    }


def write_results(results, path=RESULTS_FILE):
    """把结果写入 results.json（唯一落盘动作）。"""
    text = json.dumps(results, ensure_ascii=False, indent=2, allow_nan=False)
    pathlib.Path(path).write_text(text, encoding="utf-8")
    return path


def run(csv_path=PORTFOLIO_FILE, out=RESULTS_FILE, **kwargs):
    """完整运行并落盘；返回 (results, path)。"""
    results = build_results(csv_path, **kwargs)
    write_results(results, out)
    return results, out


if __name__ == "__main__":
    results, path = run()
    print(f"written: {path}")
    print(f"valuation status: {results['valuation']['valuation_status']}")
    print(f"risk assets: {len(results['risk']['assets'])}")
    print(f"optimize ok: {results['optimize']['ok']}")
