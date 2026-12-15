"""valuation_ytd.py — YTD 整改后数学（开源版，直接逐股路径，无代表关系/篮子）。

逐字迁移自网站 portfolio_ytd.py 的**直接路径**（_direct_result / _metrics /
_baseline_pair / _last_before_year / _year_start_ok / _align / _daily_values /
_current_mv / _download_batch），保留相同数学与容差，不含任何 DB/鉴权/缓存。

YTD 收益 = 期末组合价值 / 上年末基准组合价值 − 1；基准取每个标的「上年最后一个
有效交易日」价格，不假设 12/31；年化波动率只用本年度日收益样本 stdev(ddof=1)×√252，
不含上年末→当年首日那一日。样本不足 / 基准缺失 → insufficient_data，指标为 None，
绝不伪造 0。FX 用调用方本次快照，全期恒定。
"""

import math
from datetime import date, datetime, timedelta
from statistics import stdev

TRADING_DAYS_PER_YEAR = 252      # risk_metrics.py:52
MIN_OBSERVATIONS = 3             # portfolio_ytd.py:30
YEAR_START_LAST_DAY = 10         # portfolio_ytd.py:32


def _result(status, *, ytd_return=None, volatility=None, coverage=None,
            start_date=None, end_date=None, observations=0,
            included=None, excluded=None):
    """稳定响应体，与网站 portfolio_ytd.py:37-52 _result 同形。"""
    return {
        "status": status,
        "ytd_return": ytd_return,
        "ytd_annualized_volatility": volatility,
        "coverage": coverage,
        "start_date": start_date,
        "end_date": end_date,
        "observations": observations,
        "included_symbols": list(included or []),
        "excluded_symbols": list(excluded or []),
        "currency_basis": "USD",
    }


def _day_of(value):
    return value.date() if hasattr(value, "date") else value


def _in_year(points, now):
    return [(day, price) for day, price in points
            if _day_of(day).year == now.year]


def _last_before_year(points, now):
    prior = [(day, price) for day, price in points
             if _day_of(day).year < now.year]
    return prior[-1] if prior else None


def _year_start_ok(points, now):
    if not points:
        return False
    first_day = _day_of(points[0][0])
    cutoff = min(date(now.year, 1, YEAR_START_LAST_DAY), now.date())
    return first_day.year == now.year and first_day <= cutoff


def _align(points, symbols, min_obs):
    usable = {s: points[s] for s in symbols if len(points[s]) >= min_obs}
    if not usable:
        return [], []
    cursor = {s: 0 for s in usable}
    last = {s: None for s in usable}
    union = sorted({day for pts in usable.values() for day, _ in pts})
    rows = []
    for day in union:
        for symbol, pts in usable.items():
            while cursor[symbol] < len(pts) and pts[cursor[symbol]][0] <= day:
                last[symbol] = pts[cursor[symbol]][1]
                cursor[symbol] += 1
        if all(value is not None for value in last.values()):
            day_str = day.strftime("%Y-%m-%d") if hasattr(day, "strftime") else str(day)
            rows.append((day_str, dict(last)))
    return rows, sorted(usable)


def _settlement(price, unit_scale):
    return float(price) * float(unit_scale)


def _current_mv(symbols, shares, points, fx_rates, unit_scales):
    total = 0.0
    for symbol in symbols:
        pts = points.get(symbol) or []
        if not pts or symbol not in fx_rates or symbol not in unit_scales:
            continue
        latest = max(pts, key=lambda item: item[0])[1]
        total += shares[symbol] * _settlement(latest, unit_scales[symbol]) * fx_rates[symbol]
    return total if math.isfinite(total) and total > 0 else None


def _daily_values(rows, shares, fx_rates, unit_scales, included):
    values = []
    for day, prices in rows:
        total = 0.0
        for symbol in included:
            total += (shares[symbol] * _settlement(prices[symbol], unit_scales[symbol])
                      * fx_rates[symbol])
        if not math.isfinite(total) or total <= 0:
            return []
        values.append((day, total))
    return values


def _baseline_pair(values, baseline, included, fx_rates, unit_scales):
    total = 0.0
    latest = None
    for symbol in included:
        point = baseline.get(symbol)
        if point is None or symbol not in fx_rates or symbol not in unit_scales:
            return None, None
        value = values[symbol] * _settlement(point[1], unit_scales[symbol]) * fx_rates[symbol]
        if not math.isfinite(value) or value <= 0:
            return None, None
        total += value
        day = _day_of(point[0])
        latest = day if latest is None else max(latest, day)
    if not math.isfinite(total) or total <= 0 or latest is None:
        return None, None
    return total, latest.strftime("%Y-%m-%d")


def _metrics(series, eligible_mv, valued_mv, included, symbols, *,
             base_value, base_date, excluded=None):
    """与网站 portfolio_ytd.py:395-414 _metrics 数学一致。"""
    values = [value for _, value in series]
    daily = [values[i] / values[i - 1] - 1.0 for i in range(1, len(values))]
    if excluded is None:
        excluded = sorted(set(symbols) - set(included))
    return _result(
        "partial" if excluded else "complete",
        ytd_return=values[-1] / base_value - 1.0,
        volatility=stdev(daily) * math.sqrt(TRADING_DAYS_PER_YEAR),
        coverage=eligible_mv / valued_mv,
        start_date=base_date, end_date=series[-1][0],
        observations=len(values), included=included, excluded=excluded,
    )


def _insufficient(symbols, included):
    return _result("insufficient_data",
                   excluded=sorted(set(symbols) - set(included)))


def compute_ytd_direct(tickers, shares, closes, fx_rates, unit_scales, *,
                       now=None, min_observations=MIN_OBSERVATIONS):
    """直接逐股路径 YTD；closes 为 P2-A 下载的复权收盘 DataFrame。

    fx_rates / unit_scales：{ticker: 标量}，由调用方从本次 FX 快照与币种规格准备。
    """
    now = now or datetime.now()
    symbols = sorted(set(tickers))
    if not symbols or closes is None or getattr(closes, "empty", True):
        return _result("data_unavailable")
    points = {}
    for s in symbols:
        if s in closes.columns:
            col = closes[s].dropna()
            points[s] = [(idx, float(v)) for idx, v in col.items()
                         if math.isfinite(v) and v > 0]
        else:
            points[s] = []
    if not any(points.values()):
        return _result("data_unavailable")

    with_data = [s for s in symbols if _in_year(points.get(s) or [], now)]
    valued_mv = _current_mv(with_data, shares, points, fx_rates, unit_scales)
    if valued_mv is None:
        return _result("data_unavailable")
    eligible = [s for s in with_data
                if _last_before_year(points.get(s) or [], now) is not None
                and _year_start_ok(_in_year(points[s], now), now)]
    rows, included = _align({s: _in_year(points[s], now) for s in eligible},
                            eligible, min_observations)
    if not included or len(rows) < min_observations:
        return _insufficient(symbols, included)
    series = _daily_values(rows, shares, fx_rates, unit_scales, included)
    if len(series) < min_observations:
        return _insufficient(symbols, included)
    eligible_mv = _current_mv(included, shares, points, fx_rates, unit_scales)
    if eligible_mv is None:
        return _insufficient(symbols, included)
    baseline = {s: _last_before_year(points[s], now) for s in symbols}
    base_value, base_date = _baseline_pair(shares, baseline, included,
                                           fx_rates, unit_scales)
    if base_value is None:
        return _insufficient(symbols, included)
    return _metrics(series, eligible_mv, valued_mv, included, symbols,
                    base_value=base_value, base_date=base_date)
