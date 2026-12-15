"""optimization_analysis.py — P2-B3 编排：P2-A 行情 → Optimization 七候选结果。

严格复刻网站 solve_step4 的调用顺序与统计口径（step4_pipeline.py:473-517,
418-470），全部数学调用逐字复制的函数（optimization_solvers /
optimization_data_preparation / hrp_hierarchy），不重写 skfolio 算法、不改容差。

参数（网站默认）：years=10、min_obs_months=120、mv_max_weight=0.8、gamma=1、
l2=0.01、rf=3% 年化 / 月化、无 override、无篮子、无代表关系、无个股篮子。
七候选：max_sharpe / min_variance / factor_mv_max_sharpe / factor_mv_min_vol /
nco / rp / hrp。输出对齐 EXAMPLE_OPTIMIZE_RESULT（app-bootstrap.js:18）：
weights/risk_contrib 百分数、return/volatility 百分数、sharpe 比率。
"""

import math

import numpy as np
import pandas as pd
from skfolio.optimization import ObjectiveFunction

import risk_zoo.optimization_solvers as solvers
from risk_zoo.optimization_data_preparation import build_optimization_market_universe, rebase_assets_to_model_volatility
from risk_zoo.optimization_factors import (build_factor_returns, FACTOR_DEFS, FACTOR_LABELS,
                                           FACTOR_CONSTRUCTIONS, FACTOR_POOL_VERSION)
from risk_zoo.hrp_hierarchy import build_hrp_hierarchy, linkage_method_name
from risk_zoo.market_prices import target_window, download_closes

MIN_OBS_MONTHS = 120
MAX_WEIGHT = 0.8
GAMMA = 1.0
L2 = 0.01
YEARS = 10
N_FRONTIER = 25


def _mu_annual(monthly):
    """无 override：系统参考年化收益 = 月度样本均值×12（optimize.py:396）。"""
    gm = monthly.mean() * 12.0
    return {c: float(gm[c]) for c in monthly.columns}


def _asset_stats(rets_m, name_fn=None):
    """单资产散点统计（return/volatility/sharpe，百分数口径）——复用 rebase 后口径。"""
    out = {}
    for c in rets_m.columns:
        s = rets_m[c].dropna()
        if s.empty:
            continue
        r = float(s.mean() * 12)
        v = float(s.std() * math.sqrt(12))
        out[c] = {
            "name": name_fn(c) if name_fn else c,
            "return": round(r * 100, 2),
            "volatility": round(v * 100, 2),
            "sharpe": (r - 0.03) / v if v > 0 else None,
        }
    return out


def _solve_all(gret, monthly, factor_returns):
    """按 solve_step4 顺序求解七候选；返回 (weights_dict, fitted_dict, statuses)。"""
    weights, fitted, statuses = {}, {}, {}
    mu = _mu_annual(gret)

    # ①② Classic MV（gret，max_weight，l2=0.01）
    try:
        weights["max_sharpe"], fitted["max_sharpe"] = solvers._opt_node_mv(
            gret, max_weight=MAX_WEIGHT, gamma=GAMMA,
            objective=ObjectiveFunction.MAXIMIZE_RATIO, l2=L2)
        statuses["max_sharpe"] = "success"
    except Exception as e:
        weights["max_sharpe"], statuses["max_sharpe"] = {}, f"failed:{type(e).__name__}"
    try:
        weights["min_variance"], fitted["min_variance"] = solvers._opt_node_mv(
            gret, max_weight=MAX_WEIGHT, gamma=GAMMA,
            objective=ObjectiveFunction.MINIMIZE_RISK, l2=L2)
        statuses["min_variance"] = "success"
    except Exception as e:
        weights["min_variance"], statuses["min_variance"] = {}, f"failed:{type(e).__name__}"

    # ③④ Factor MV（因子模型，univ_f=fac_f=120月共同窗口）
    factor_ok = factor_returns is not None and not factor_returns.empty
    if factor_ok:
        common = monthly.index.intersection(factor_returns.index)
        univ_f = monthly.loc[common]
        fac_f = factor_returns.loc[common]
        if len(univ_f) >= MIN_OBS_MONTHS:
            try:
                weights["factor_mv_max_sharpe"], fitted["factor_mv_max_sharpe"] = \
                    solvers._opt_factor_mv(
                        univ_f, fac_f, max_weight=MAX_WEIGHT, gamma=GAMMA,
                        objective=ObjectiveFunction.MAXIMIZE_RATIO, l2=L2)
                statuses["factor_mv_max_sharpe"] = "success"
            except Exception as e:
                weights["factor_mv_max_sharpe"], statuses["factor_mv_max_sharpe"] = {}, f"failed:{type(e).__name__}"
            try:
                weights["factor_mv_min_vol"], fitted["factor_mv_min_vol"] = \
                    solvers._opt_factor_mv(
                        univ_f, fac_f, max_weight=MAX_WEIGHT, gamma=GAMMA,
                        objective=ObjectiveFunction.MINIMIZE_RISK, l2=L2)
                statuses["factor_mv_min_vol"] = "success"
            except Exception as e:
                weights["factor_mv_min_vol"], statuses["factor_mv_min_vol"] = {}, f"failed:{type(e).__name__}"
        else:
            statuses["factor_mv_max_sharpe"] = statuses["factor_mv_min_vol"] = "insufficient_history"
    else:
        statuses["factor_mv_max_sharpe"] = statuses["factor_mv_min_vol"] = "factor_data_unavailable"

    # ⑤ NCO（无 max_weight）/ ⑥ RP / ⑦ HRP（monthly）
    for key, fn, kwargs in (
        ("nco", solvers._opt_nco, {"gamma": GAMMA}),
        ("rp", solvers._opt_rp, {"max_weight": MAX_WEIGHT}),
        ("hrp", solvers._opt_hrp, {"max_weight": MAX_WEIGHT}),
    ):
        try:
            weights[key], fitted[key] = fn(monthly, **kwargs)
            statuses[key] = "success"
        except Exception as e:
            weights[key], statuses[key] = {}, f"failed:{type(e).__name__}"
    return weights, fitted, statuses


def _stats_for(key, weights, rets_m, cov_annual):
    """七组统计（网站 _stats：收益=mean×12、模型波动=sqrt(wᵀΣw)、Sharpe=(r-rf)/σ）。"""
    if not weights:
        return 0.0, 0.0, None
    return solvers._stats(weights, rets_m, cov_annual)


def _risk_contrib(weights, rets_m):
    if not weights:
        return None
    return solvers._risk_contrib_dict(weights, rets_m)


def _brick(results, cov_by_space):
    """把单候选的 weights/stats/rc 装配为前端卡片（百分数口径）。"""
    key = results["key"]
    weights = results["weights"]
    if not weights:
        return {"weights": {}, "return": None, "volatility": None,
                "sharpe": None, "risk_contrib": {}, "status": results["status"]}
    total = sum(weights.values()) or 1.0
    rc = results["rc"] or {}
    return {
        "weights": {k: round(v / total * 100, 2) for k, v in weights.items()},
        "return": round(results["ret"] * 100, 2),
        "volatility": round(results["vol"] * 100, 2),
        "sharpe": round(results["sharpe"], 4) if results["sharpe"] is not None else None,
        "risk_contrib": {k: round(v * 100, 2) for k, v in rc.items()},
        "status": results["status"],
    }


def _hrp_hierarchy_block(fitted_hrp, monthly):
    """从同次 fitted 提取 HRP hierarchy（optimization_service.py:191-215）。"""
    if fitted_hrp is None:
        return None
    try:
        cluster = getattr(fitted_hrp, "hierarchical_clustering_estimator_", None)
        if cluster is None:
            return None
        raw = getattr(cluster, "linkage_matrix_", None)
        condensed = getattr(cluster, "condensed_distance_", None)
        if raw is None or condensed is None:
            return None
        labels = [str(c) for c in monthly.columns]
        names = getattr(fitted_hrp, "feature_names_in_", None)
        if names is not None and [str(n) for n in names] != labels:
            return None
        method = linkage_method_name(getattr(cluster, "linkage_method", None))
        return build_hrp_hierarchy(labels, raw, condensed, method)
    except Exception:
        return None


def optimize(closes, *, factor_returns=None, now=None, yf_download=None):
    """完整 Optimization；返回对齐 EXAMPLE_OPTIMIZE_RESULT + 扩展块的结果 dict。

    closes：P2-A 复权日收盘 DataFrame（列为 gated 前全 ticker）。
    factor_returns：9 因子月收益；None 时按网站口径下载 12 ETF 构造。
    yf_download：可选注入，透传给因子行情下载（统一入口测试用）。
    """
    rep_map = {c: c for c in closes.columns}
    uni = build_optimization_market_universe(
        closes=closes, rep_map=rep_map, min_obs_months=MIN_OBS_MONTHS,
        name_fn=lambda c: {"name": c})
    gated = list(uni.gated_cols)
    if not gated:
        return {"ok": False, "status": "insufficient_common_history",
                "assets": {}, "frontier": [], "failed_tickers": list(closes.columns)}

    gret = uni.monthly[[c for c in gated if c in uni.monthly.columns]].copy()
    monthly = uni.monthly[[c for c in gated if c in uni.monthly.columns]].copy()
    if factor_returns is None:
        factor_returns, _ = build_factor_returns(years=YEARS, now=now,
                                                 yf_download=yf_download)

    weights, fitted, statuses = _solve_all(gret, monthly, factor_returns)

    # 展示协方差：各自空间一次（Classic MV=gret、Factor=因子共同窗口、层次=monthly）
    cov_gret = solvers.model_covariance_annual(gret)
    cov_monthly = solvers.model_covariance_annual(monthly)
    cov_by_space = {
        "gret": cov_gret,
        "monthly": cov_monthly,
    }

    spaces = {
        "max_sharpe": (gret, cov_gret), "min_variance": (gret, cov_gret),
        "factor_mv_max_sharpe": (monthly, cov_monthly),
        "factor_mv_min_vol": (monthly, cov_monthly),
        "nco": (monthly, cov_monthly), "rp": (monthly, cov_monthly),
        "hrp": (monthly, cov_monthly),
    }
    results = {}
    for key in ("max_sharpe", "min_variance", "factor_mv_max_sharpe",
                "factor_mv_min_vol", "nco", "rp", "hrp"):
        w = weights.get(key, {})
        rets, cov = spaces[key]
        ret, vol, sharpe = _stats_for(key, w, rets, cov)
        results[key] = {
            "key": key, "weights": w, "status": statuses.get(key, "failed"),
            "ret": ret, "vol": vol, "sharpe": sharpe,
            "rc": _risk_contrib(w, rets),
        }

    cards = {key: _brick(results[key], cov_by_space) for key in results}
    nco_clusters = []
    try:
        labels = np.asarray(fitted["nco"].clustering_estimator_.labels_)
        for c in sorted(set(labels.tolist())):
            members = [col for col, lab in zip(monthly.columns, labels) if lab == c]
            cw = sum(weights["nco"].get(m, 0.0) for m in members)
            nco_clusters.append({"members": members, "weight": round(cw * 100, 2)})
    except Exception:
        nco_clusters = []
    cards["nco"]["clusters"] = nco_clusters

    # 无 override：mu_effective_annual 保持 None（网站 _compute_frontier:455-464
    # 仅 override 生效时才复原并传入），否则会错误触发 Pareto 守卫降级。
    frontier = solvers._compute_efficient_frontier(
        gret, max_weight=MAX_WEIGHT, gamma=GAMMA, cov_annual=cov_gret,
        n_points=N_FRONTIER, mu_effective_annual=None)

    return {
        "ok": True,
        "n_merged": len(gated),
        "assets": _asset_stats(gret),
        "groups": {c: c for c in gated},
        "tickers": list(gated),
        "frontier": frontier,
        "max_sharpe": cards["max_sharpe"],
        "min_variance": cards["min_variance"],
        "factor_mv_max_sharpe": cards["factor_mv_max_sharpe"],
        "factor_mv_min_vol": cards["factor_mv_min_vol"],
        "nco": cards["nco"],
        "rp": cards["rp"],
        "hrp": cards["hrp"],
        "hrp_hierarchy": _hrp_hierarchy_block(fitted.get("hrp"), monthly),
        "statuses": statuses,
        "required_vintage": uni.monthly.index[-1].strftime("%Y-%m") if len(uni.monthly) else None,
        "factor_pool_version": FACTOR_POOL_VERSION,
    }
