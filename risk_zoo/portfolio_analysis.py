"""portfolio_analysis.py — P2-B1 编排：P2-A 行情数据 → Portfolio Analysis 结构化结果。

输出形状对齐 EXAMPLE_VALUATION_RESULT（public/js/example-valuation-projection.js:291-295）
与生产 POST 投影（current_valuation_post_projection.py:328-359）：
  input.holdings / total_value_usd / valued_count / total_count / valuation_status /
  valuation_completeness  +  representative_projection  +  fund_top_holdings
并附开源版扩展块（history_outlook / ytd / distributions / coverage），供后续 report.html
渲染。不实现 Risk/Optimization，不生成 results.json，不写缓存/DB。
"""

import math

from risk_zoo.market_input import build_market_data
from risk_zoo.market_currency import FxSnapshot
from risk_zoo.valuation_analysis import compute_rows, compute_outlook
from risk_zoo.valuation_distribution import build_distributions
from risk_zoo.valuation_ytd import compute_ytd_direct, MIN_OBSERVATIONS


def _identity_projection(tickers, mv_by_ticker):
    """无代表关系 → 恒等映射，字段与网站 project_representative_market_values 同形。"""
    total = sum(mv_by_ticker.values())
    return {
        "original_to_effective": {t: t for t in tickers},
        "effective_market_values": dict(mv_by_ticker),
        "members_by_effective": {t: [t] for t in tickers},
        "representative_links_used": {},
        "total_original_market_value": total,
        "total_effective_market_value": total,
    }


def _status_block(rows, total_usd):
    """overall_status → valuation_status/completeness（网站 _status_mapping:157-163）。

    全 valued → ok/complete；有 unvalued → partial/partial；全 dropped → ok/none
    （全部 unvalued 网站不形成 Snapshot，这里显式 data_unavailable，不伪造空估值）。
    """
    valued = sum(1 for r in rows if r["valuation_status"] == "valued")
    if valued == len(rows) and rows:
        return "ok", "complete", None
    if valued == 0:
        return "data_unavailable", "none", "所有持仓均未成功估值"
    return "partial", "partial", "部分持仓未成功估值"


def analyze(csv_text, *, years=10, now=None, yf_download=None,
            meta_fetcher=None, fx_fetcher=None, with_fx=True, market_data=None):
    """完整 Portfolio Analysis：复用 P2-A 数据 → 结构化结果 dict。

    market_data：可选的已构建 P2-A 数据（含 closes/fx/currencies/holdings/meta）。
    由统一入口传入以避免重复下载持仓行情；None 时自行构建（保持既有单模块用法）。
    """
    md = market_data if market_data is not None else build_market_data(
        csv_text, years=years, now=now, yf_download=yf_download,
        meta_fetcher=meta_fetcher, fx_fetcher=fx_fetcher, with_fx=with_fx)
    closes = md["closes"]
    rows, total_usd = compute_rows(md["holdings"], closes, md["currencies"], md["fx"])

    status, completeness, message = _status_block(rows, total_usd)
    valued_rows = [r for r in rows if r["valuation_status"] == "valued"]
    mv_by_ticker = {r["ticker"]: r["market_value_usd"] for r in valued_rows}
    tickers = [h["ticker"] for h in md["holdings"]]

    # 历史年化表现（仅无优化器部分）
    outlook = compute_outlook(closes, list(mv_by_ticker.keys()), mv_by_ticker)
    # YTD：直接逐股路径，注入本次 FX 与单位口径
    fx_rates = {}
    unit_scales = {}
    for r in valued_rows:
        spec = md["currencies"][r["ticker"]]
        fx_rates[r["ticker"]] = r["fx_to_usd"]
        unit_scales[r["ticker"]] = spec["unit_scale"]
    ytd_tickers = list(fx_rates.keys())   # 仅对成功估值且具备 FX/单位口径的标的算 YTD
    ytd_shares = {h["ticker"]: h["shares"] for h in md["holdings"]}
    ytd = compute_ytd_direct(
        ytd_tickers, ytd_shares, closes, fx_rates, unit_scales, now=now)

    distributions = build_distributions(rows, total_usd)

    # 覆盖率：成功估值持仓占比 + Outlook 市值覆盖率
    coverage = {
        "valued_count": len(valued_rows),
        "total_count": len(rows),
        "holdings_coverage": (len(valued_rows) / len(rows)) if rows else None,
        "outlook_coverage": outlook.get("portfolio_coverage"),
        "ytd_coverage": ytd.get("coverage"),
    }

    input_block = {
        "holdings": rows,
        "total_value": total_usd,       # 展示币种 USD，与 total_value_usd 相同
        "total_value_currency": "USD",
        "total_value_usd": total_usd,
        "valuation_status": status,
        "valuation_completeness": completeness,
        "valued_count": len(valued_rows),
        "total_count": len(rows),
        "fx_as_of": (md["fx"] or {}).get("as_of"),
        "fx_source": (md["fx"] or {}).get("source"),
        "fx_degraded": (md["fx"] or {}).get("degraded", False),
        "display_currency_degraded": False,
    }

    return {
        "input": input_block,
        "total_value": total_usd,
        "total_value_currency": "USD",
        "total_value_usd": total_usd,
        "valuation_status": status,
        "valuation_message": message,
        "representative_projection": _identity_projection(tickers, mv_by_ticker),
        "fund_top_holdings": {},         # 无基金成分 provider：显式空，不伪造
        "history_outlook": outlook,
        "ytd": ytd,
        "distributions": distributions,
        "coverage": coverage,
        "meta": md["meta"],
    }
