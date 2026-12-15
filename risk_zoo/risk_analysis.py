"""risk_analysis.py — P2-B2 编排：P2-A 行情 → Risk Analysis 结构化结果。

薄编排层，逐表达式对齐网站 risk_analysis_endpoint.py 的 _measure_row/:201-231、
_ten_year_floor/:162-173、_sample_status/:176-181、响应组装/:289-298。
全部风险数学来自逐字复制的 risk_metrics.py（compute_downside_risk /
compute_upside_risk + skfolio），本层不实现任何指标公式、不放宽容差、不改 golden。

数据契约对齐 EXAMPLE_RISK_RESULT（public/js/example-risk-data.js:3）：
  status / history_years / min_observations / required_vintage / excluded_crypto /
  vix（上涨侧 UPSIDE_KEYS）/ assets[]（下跌侧 DOWNSIDE_KEYS）。
每行字段：ticker/members/status/reason/sample_start/as_of/observations/
sufficient_history/sample_status/metrics（risk_analysis_endpoint.py:184-198）。
"""

from datetime import date

import pandas as pd

import risk_zoo.risk_metrics as risk_metrics
from risk_zoo.market_prices import download_closes, target_window
from risk_zoo.valuation_analysis import _is_crypto   # 与网站共用的 -USD crypto 判定真源

VIX_TICKER = "^VIX"
HISTORY_YEARS = 10
MIN_OBSERVATIONS = 750
ROW_OK = "ok"
ROW_INSUFFICIENT = "insufficient_data"
ROW_UNAVAILABLE = "unavailable"
SAMPLE_COMPLETE = "complete_10y"
SAMPLE_SHORTER = "shorter_than_10y"


def _ten_year_floor(as_of):
    """完整 10 年日期下限（endpoint.py:162-173）；02-29→02-28。"""
    if not as_of:
        return None
    try:
        day = date.fromisoformat(as_of)
    except (TypeError, ValueError):
        return None
    try:
        return day.replace(year=day.year - HISTORY_YEARS).isoformat()
    except ValueError:
        return day.replace(year=day.year - HISTORY_YEARS, day=28).isoformat()


def _sample_status(status, sufficient_history):
    if status == ROW_OK:
        return SAMPLE_COMPLETE if sufficient_history else SAMPLE_SHORTER
    if status == ROW_INSUFFICIENT:
        return ROW_INSUFFICIENT
    return ROW_UNAVAILABLE


def _row(ticker, members, status, reason, sample_start, as_of, observations,
         sufficient_history, metrics):
    """单行统一形状（endpoint.py:184-198），VIX 与普通标的共用。"""
    return {
        "ticker": ticker,
        "members": list(members),
        "status": status,
        "reason": reason,
        "sample_start": sample_start,
        "as_of": as_of,
        "observations": int(observations),
        "sufficient_history": bool(sufficient_history),
        "sample_status": _sample_status(status, sufficient_history),
        "metrics": metrics,
    }


def _measure_row(compute, keys, ticker, members, closes):
    """单列 → 指标行（endpoint.py:201-231 逐表达式）。缺列/空列/样本不足收敛为行状态。"""
    if ticker not in closes.columns:
        return _row(ticker, members, ROW_UNAVAILABLE, "column_missing",
                    None, None, 0, False, None)
    series = closes[ticker].dropna()
    if series.empty:
        return _row(ticker, members, ROW_UNAVAILABLE, "empty_series",
                    None, None, 0, False, None)
    dates = [stamp.strftime("%Y-%m-%d") for stamp in series.index]
    prices = [float(value) for value in series.to_numpy()]
    try:
        result = compute(prices, dates, min_observations=MIN_OBSERVATIONS)
    except risk_metrics.RiskMetricInputError as exc:
        return _row(ticker, members, ROW_UNAVAILABLE, exc.reason,
                    dates[0], dates[-1], 0, False, None)
    sufficient = False
    floor = _ten_year_floor(result["as_of"])
    if floor is not None and dates[0] <= floor:
        sufficient = True
    if result["status"] != risk_metrics.STATUS_OK:
        return _row(ticker, members, ROW_INSUFFICIENT, result["reason"],
                    dates[0], result["as_of"], result["observations"], False, None)
    metrics = {key: result[key] for key in keys}
    return _row(ticker, members, ROW_OK, None, dates[0], result["as_of"],
                result["observations"], sufficient, metrics)


def analyze_risk(tickers, closes, *, vix_closes=None, now=None):
    """返回 Risk Analysis 响应 dict，字段对齐网站 /risk-analysis 与 EXAMPLE_RISK_RESULT。

    tickers     : 已规范化持仓代码列表（保序去重，无代表关系 — 本阶段不引入代理）。
    closes      : P2-A 下载的复权收盘 DataFrame（列为 ticker）。
    vix_closes  : ^VIX 上涨侧行情；None 时用 target_window() 同批下载（yf 支持 ^VIX）。
    crypto 以 -USD 判定在指标计算前排除，excluded_crypto 显式上报，不静默。
    """
    effective = [t for t in dict.fromkeys(tickers) if not _is_crypto(t)]
    excluded_crypto = [t for t in dict.fromkeys(tickers) if _is_crypto(t)]

    frame = closes if closes is not None else pd.DataFrame()
    start, end, required_v = target_window(now=now, years=HISTORY_YEARS)
    if vix_closes is None and VIX_TICKER not in frame.columns:
        vix_closes = download_closes([VIX_TICKER], start, end)
    if vix_closes is not None and VIX_TICKER in vix_closes.columns:
        frame = frame.copy()
        frame[VIX_TICKER] = vix_closes[VIX_TICKER]

    vix_row = _measure_row(risk_metrics.compute_upside_risk,
                           risk_metrics.UPSIDE_KEYS, VIX_TICKER, [], frame)
    assets = [
        _measure_row(risk_metrics.compute_downside_risk,
                     risk_metrics.DOWNSIDE_KEYS, t, [t], frame)
        for t in effective
    ]
    return {
        "status": ROW_OK,
        "history_years": HISTORY_YEARS,
        "min_observations": MIN_OBSERVATIONS,
        "required_vintage": required_v,
        "excluded_crypto": excluded_crypto,
        "vix": vix_row,
        "assets": assets,
    }
