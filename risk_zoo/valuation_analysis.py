"""valuation_analysis.py — 开源版 Portfolio Analysis 核心（USD 中枢，纯计算）。

数学逐字沿用网站：
  - 市值 current_valuation_row_assembly.py:154-162：settlement=price×unit_scale、
    market_value_usd=round(shares×settlement×fx_to_usd, 2)（仅最终两位 round）；
  - 权重 current_valuation_post_projection.py:199-203：round(mv_usd/total×100, 2)
    （百分数，前端 /100）；
  - 汇总 snapshot_builder.py:128-148：valued 行求和，unvalued 不进总值；
  - 投影 current_valuation_post_projection.py:227-359：31 键 holdings + input 块。

历史年化表现只实现**不依赖优化器**的部分：月度收益样本均值×12（预期年化收益）、
月度收益样本 stdev(ddof=1)×√12（年化波动率），对应网站无 override 分支
（current_valuation_outlook.py:157-166 + 前端 current-valuation-apply.js:356-360）。
网站的 Ledoit-Wolf 协方差/因子 μ 属 Optimization，本阶段不复制，显式留待后续。
"""

import math

from risk_zoo.market_currency import CurrencySpec, rate


def _is_finite(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _latest_price(closes, ticker):
    """最新有效复权收盘价；无数据返回 None（不伪造）。"""
    if closes is None or ticker not in closes.columns:
        return None
    col = closes[ticker].dropna()
    if col.empty:
        return None
    value = float(col.iloc[-1])
    return value if _is_finite(value) and value > 0 else None


def _fx_to_usd(currency, fx_snapshot):
    """结算币种 → USD 标量；无快照或非支持币种返回 None。

    fx_snapshot 可为 FxSnapshot 对象或其 to_dict() 结果（P2-A 输出为 dict），
    统一还原为 FxSnapshot 后再调用纯函数 rate()。
    """
    if not fx_snapshot:
        return None
    snap = fx_snapshot
    if isinstance(fx_snapshot, dict):
        from risk_zoo.market_currency import FxSnapshot
        snap = FxSnapshot(
            usd_hkd=fx_snapshot["usd_hkd"], usd_cny=fx_snapshot["usd_cny"],
            as_of=fx_snapshot.get("as_of", ""), source=fx_snapshot.get("source", ""),
            degraded=fx_snapshot.get("degraded", False),
            age_days=fx_snapshot.get("age_days", 0.0))
    try:
        r = rate(currency, "USD", snap)
    except Exception:
        return None
    return r if _is_finite(r) and r > 0 else None


def compute_rows(holdings, closes, currencies, fx_snapshot):
    """逐持仓计算估值行；返回 (rows, total_usd)。

    row 字段对齐网站 POST holdings 的关键子集：ticker/shares/price/native_price/
    currency/unit_scale/market_value_usd/market_value_display/weight/valuation_status/
    dropped/drop_reason/fx_to_usd。unvalued 不进 total，weight=None。
    """
    rows = []
    total = 0.0
    for h in holdings:
        t, shares = h["ticker"], h["shares"]
        spec_d = currencies.get(t, {})
        spec = CurrencySpec(**spec_d) if spec_d else None
        price = _latest_price(closes, t)          # auto_adjust 收盘价
        fx = _fx_to_usd(spec.currency, fx_snapshot) if spec else None
        reason = None
        if spec is None or not spec.supported:
            reason = "unsupported_currency"
        elif price is None:
            reason = "price_unavailable"
        elif fx is None:
            reason = "fx_unavailable"

        if reason is None:
            settlement = spec.settlement_price(price)   # 唯一单位换算入口
            mv_raw = shares * settlement * fx
            if not math.isfinite(mv_raw) or mv_raw < 0:
                raise ValueError(f"market_value_usd 非有限或为负: {t}, raw={mv_raw!r}")
            mv_usd = round(mv_raw, 2)
            total += mv_usd
        else:
            settlement, mv_usd = None, None

        rows.append({
            "ticker": t,
            "raw_ticker": t,
            "normalized_ticker": t,
            "resolved_ticker": t,
            "shares": shares,
            "valuation_status": "valued" if reason is None else "unvalued",
            "dropped": reason is not None,
            "drop_reason": reason,
            "price": round(price, 4) if price is not None else None,
            "native_price": price,
            "currency": spec.currency if spec else None,
            "unit_scale": spec.unit_scale if spec else None,
            "fx_to_usd": fx,
            "market_value_usd": mv_usd,
            "market_value_display": mv_usd,   # 游客默认展示币种 USD
            "weight": None,                    # 下方按 total 统一回填（百分数）
        })
    total = round(total, 2)
    for row in rows:
        mv = row["market_value_usd"]
        if row["valuation_status"] == "valued" and _is_finite(mv) and total > 0:
            row["weight"] = round(mv / total * 100, 2)   # 网站口径：百分数
    return rows, total


MIN_OBS_MONTHS = 120  # current_valuation_outlook.py:53


def _is_crypto(ticker):
    """Crypto 判定唯一真源（optimization_data_preparation.py:63-71）：-USD 后缀。"""
    return bool(ticker) and ticker.upper().endswith("-USD")


def _insight(status, *, common_months=None, included=None, excluded=None,
             eligible_mv=None, valued_mv=None):
    """fail-closed 同形出口（对齐 current_valuation_outlook.py:76-117 _outlook_response）。"""
    coverage = (eligible_mv / valued_mv
                if eligible_mv is not None and valued_mv and valued_mv > 0 else None)
    included, excluded = list(included or []), list(excluded or [])
    return {
        "status": status,
        "expected_annual_return": None, "model_variance": None,
        "model_volatility": None, "portfolio_coverage": coverage,
        "eligible_market_value_usd": eligible_mv,
        "successfully_valued_market_value_usd": valued_mv,
        "eligible_holding_count": len(included),
        "successfully_valued_holding_count": len(included) + len(excluded),
        "included_symbols": included, "excluded_symbols": excluded,
        "common_months": common_months,
        "expected_return_source": "historical_sample",
    }


def compute_outlook(closes, valued_tickers, mv_by_ticker):
    """Current Portfolio 历史年化指标——逐表达式对齐网站权威链（无 override，无求解器）。

    权威链：compute_current_portfolio_outlook（current_valuation_outlook.py:192-286）
      → build_optimization_market_universe（optimization_data_preparation.py:132-181）：
        月收益 = closes.resample("ME").last().pct_change(fill_method=None)（:147）；
        单标的 hist_len>=120 且非 crypto 才 gated（:148-154）；
        共同月 = monthly_all[gated].dropna(how="any").tail(120)（:159）；
        common_history_ok = len(monthly)>=120（:163）。
      → _compute_outlook_moments（current_valuation_outlook.py:126-173）：
        权重 w = 合格资产市值/合格总市值（:145-147，市值加权）；
        μ_annual = monthly.mean()*12（optimize.py:396 gret.mean()*12，无 override）；
        expected = w·μ_annual（:157-158）；
        协方差 = LedoitWolf(monthly).covariance_ *12（optimization_solvers.py:376-397），
        model_variance = wᵀΣ w，volatility = sqrt(max(var,0))（:164-166）。
      → _outlook_response：coverage = eligible_mv/valued_mv（:95-98）。

    只调用 sklearn.covariance.LedoitWolf（成熟库内置实现，不重写收缩算法），
    不引入 Optimization 求解流程。任何不可计算状态 fail-closed 指标全 None。
    """
    import numpy as np
    from sklearn.covariance import LedoitWolf

    tickers = list(dict.fromkeys(valued_tickers))  # 保首次出现序（权重列序契约）
    valued_mv = float(sum(mv_by_ticker.values())) if mv_by_ticker else 0.0
    if closes is None or getattr(closes, "empty", True) or not tickers or valued_mv <= 0:
        return _insight("data_unavailable", common_months=None,
                        valued_mv=valued_mv or None)

    monthly_all = closes.resample("ME").last().pct_change(fill_method=None)
    hist_len = {c: int(monthly_all[c].dropna().count()) for c in tickers
                if c in monthly_all.columns}
    gated = [c for c in tickers
             if hist_len.get(c, 0) >= MIN_OBS_MONTHS and not _is_crypto(c)]
    included = sorted(c for c in gated if c in monthly_all.columns)  # 权威 used_hist_tickers=sorted（:254）
    excluded = sorted(set(tickers) - set(included))
    eligible_mv = float(sum(mv_by_ticker.get(c, 0.0) for c in included))

    if not included:
        return _insight("no_eligible_holdings", valued_mv=valued_mv,
                        included=[], excluded=excluded)
    monthly = monthly_all[included].dropna(how="any").tail(MIN_OBS_MONTHS)
    if len(monthly) < MIN_OBS_MONTHS:
        return _insight("insufficient_common_history", common_months=len(monthly),
                        included=included, excluded=excluded,
                        eligible_mv=eligible_mv, valued_mv=valued_mv)

    total = sum(mv_by_ticker[c] for c in included)
    w = np.array([mv_by_ticker[c] / total for c in included], dtype=float)
    mu_annual = (monthly.mean() * 12.0).to_numpy()      # 无 override：历史样本均值×12
    expected = float(w @ mu_annual)
    try:
        cov_annual = np.asarray(LedoitWolf().fit(monthly).covariance_) * 12.0
        variance = float(w @ cov_annual @ w)
        volatility = float(math.sqrt(max(variance, 0.0)))
        status = "ok"
    except Exception:
        variance = volatility = None
        status = "computation_failed"

    out = _insight(status, common_months=len(monthly), included=included,
                   excluded=excluded, eligible_mv=eligible_mv, valued_mv=valued_mv)
    out["expected_annual_return"] = expected if status == "ok" else None
    out["model_variance"] = variance
    out["model_volatility"] = volatility
    out["expected_return_source"] = "historical_sample"
    return out
