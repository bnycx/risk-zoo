"""optimization_data_preparation.py — optimization「历史月度数据准备 / 历史门禁 /
Crypto 排除 / 共同样本裁剪」职责。

自 optimize.py 的 compute_step4_json **物理搬迁**而来（逐表达式原样）：
保持 resample("ME") + pct_change(fill_method=None) 的月度口径、
hist_len 的列迭代顺序、gated_cols 的两级门禁（先历史长度、再 -USD）、
dropped_hist / dropped_crypto 的内容与顺序、listwise dropna(how="any")、
最近 min_obs_months 行的统一窗口裁剪、common_history_ok 的判定，
以及 assets 的单标的年化统计。

依赖方向（单向，无循环依赖）：

    optimize.py  ──▶  optimization_data_preparation.py

  - optimize.py 仍负责调用外部数据提供者 prepare_collapsed（网络 / 缓存边界），
    处理「closes 空」的 early return，再把 closes / rep_map / min_obs_months 与
    名称查询函数交给本模块；这保证 optimize.prepare_collapsed 这一正式外部数据
    monkeypatch seam 继续命中（测试注入无需改写）。
  - 本模块不 import optimize.py、不访问网络、不访问缓存、不读数据库，
    只处理传入的 DataFrame 与映射。

本模块只产出**客观数据准备结果**，不决定：
    optimization_status / optimization_reason / MV 可行性 /
    factor_model_status / solver failure / 最终 response。
common_history_ok 作为结果字段返回，状态与 reason 继续由 compute_step4_json
按现行逻辑裁决。
"""

import math
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Tuple

import numpy as np

from risk_zoo.financial_assumptions import RISK_FREE_RATE_ANNUAL


@dataclass
class OptimizationMarketUniverse:
    """compute_step4_json 数据准备段的客观结果容器。

    字段值 / 类型 / 顺序一律保持搬迁前原样：不排序、不复制、不归一化 ticker、
    不做额外计算、不隐藏失败状态。list 仍是 list、dict 仍是 dict，
    DataFrame 仍是同一语义的 DataFrame。

    字段顺序 = 生产代码的生成顺序（见 build_optimization_market_universe）。
    """

    closes: Any
    rep_map: Dict[str, str]
    rep_universe: List[str]
    monthly_all: Any
    hist_len: Dict[str, int]
    gated_cols: List[str]
    dropped_hist: List[Tuple[str, int]]
    dropped_crypto: List[str]
    closes_gated: Any
    monthly: Any
    common_history_ok: bool
    assets: Dict[str, Dict[str, Any]]


def is_crypto_ticker(ticker):
    """Optimization 锁定的 Crypto 判定唯一真源：``-USD`` 后缀、与历史长度无关。

    该规则由 test_optimization_data_preparation_equivalence.py /
    test_optimization_data_preparation_seam.py 逐字锁定（正式合同，非宽泛猜测）。
    Risk Analysis（risk_analysis_endpoint）复用本函数排除 Crypto；
    任何其他调用点同样必须复用本函数，禁止另写一套可能漂移的判定。
    """
    return bool(ticker) and ticker.upper().endswith("-USD")


def build_asset_scatter_stats(monthly, name_fn, model_cov_annual=None,
                              mu_effective_annual=None):
    """单资产散点的年化收益 / 波动 / 夏普（与组合点、前沿同一口径）。

    model_cov_annual 为本次已算好的年化 Ledoit-Wolf 协方差（列序 = monthly.columns）：
    vol 取对角线 sqrt(Σ_ii)，sharpe 随该波动率重算。None 时沿用月度样本 std×√12
    的降级语义（与优化主链展示协方差失败时的回落一致），不新增静默伪装。
    vol = 0 时 Sharpe 无有限定义 → sharpe 为 None（缺失语义，不伪造 0）。
    mu_effective_annual 提供时（dict 资产键 → 年化小数），纵轴取该资产分量，
    与求解器 / 前沿 / 组合点共用同一份有效收益；未提供时保持历史样本均值×12。
    """
    cov = np.asarray(model_cov_annual, dtype=float) if model_cov_annual is not None else None
    assets = {}
    for i, c in enumerate(monthly.columns):
        if mu_effective_annual is None:
            mu = float(monthly[c].mean() * 12)
        else:
            mu_key = c if c in mu_effective_annual else None
            if mu_key is None:
                # 有效资产空间无法映射该资产 → fail closed，不绘制该点收益。
                continue
            mu = float(mu_effective_annual[mu_key])
            if not math.isfinite(mu):
                raise ValueError("build_asset_scatter_stats: 非有限有效收益 %s" % c)
        if cov is None:
            vol = float(monthly[c].std() * math.sqrt(12))
        else:
            vol = math.sqrt(max(float(cov[i, i]), 0.0))
        assets[c] = {
            "name": name_fn(c)["name"],
            "return": round(mu * 100, 2),
            "volatility": round(vol * 100, 2),
            # σ = 0 → Sharpe 无有限定义，用缺失值表达（不伪造 0）。
            "sharpe": round((mu - RISK_FREE_RATE_ANNUAL) / vol, 3) if vol > 0 else None,
        }
    return assets


def rebase_assets_to_model_volatility(assets, monthly, model_cov_annual,
                                      mu_effective_annual=None):
    """以本次已算好的年化 LW 协方差 / 有效收益覆盖散点 vol,return,sharpe。

    在求解阶段调用：展示协方差此时已由 _display_covariances 算出，直接复用、不新增拟合。
    名字沿用数据准备段已生成的值，不重复调用 name_fn（保持 get_meta seam 只命中一次）。
    收益映射不完整时（有效资产键与 monthly 列不一致）保持原散点值，不改篮子生命周期。
    """
    if model_cov_annual is None and mu_effective_annual is None:
        return assets
    if mu_effective_annual is not None and not all(
            c in mu_effective_annual for c in monthly.columns):
        return assets
    refreshed = build_asset_scatter_stats(
        monthly, lambda c: {"name": assets[c]["name"]}, model_cov_annual,
        mu_effective_annual)
    assets.update(refreshed)
    return assets


def build_optimization_market_universe(closes, rep_map, min_obs_months, name_fn):
    """由「prepare_collapsed 的结果」构造优化市场宇宙（纯数据准备，逐表达式原样）。

    参数
    ----
    closes, rep_map : prepare_collapsed 的产出（由 optimize.py 取得后传入，
        本模块不自行调用 prepare_collapsed）。
    min_obs_months : 历史月数门禁门槛（现行生产默认 120）。
    name_fn : 资产名称查询函数，签名 name_fn(code) -> {"name": ...}。
        由 optimize.py 在**调用时**以其模块全局 get_meta 传入，
        故 optimize.get_meta 的 monkeypatch seam 继续生效（不在此处 import data）。
    """
    # 优化宇宙 = 全部通过 Proxy 过滤与历史门禁的标的
    # 顺序 = rep_map 插入顺序（用户输入归一后的首次出现顺序），与 PYTHONHASHSEED 无关
    rep_universe = list(dict.fromkeys(rep_map.values()))
    monthly_all = closes.resample("ME").last().pct_change(fill_method=None)
    hist_len = {c: int(monthly_all[c].dropna().count()) for c in rep_universe
                if c in monthly_all.columns}
    gated_cols = [c for c in rep_universe if hist_len.get(c, 0) >= min_obs_months]
    gated_cols = [c for c in gated_cols if not is_crypto_ticker(c)]
    dropped_hist = [(c, hist_len[c]) for c in rep_universe
                    if hist_len.get(c, 0) < min_obs_months and not is_crypto_ticker(c)]
    dropped_crypto = [c for c in rep_universe if is_crypto_ticker(c)]
    closes_gated = closes[[c for c in gated_cols if c in closes.columns]]
    # 统一 120 月合同：单 ticker 门禁 → listwise 共同月 → 只取最近 min_obs_months 行。
    # 五个优化器共用这同一份 monthly；更长历史一律不得进入任何求解器，
    # 列序仍为 gated_cols 顺序（不排序、不归一化）。
    monthly = monthly_all[gated_cols].dropna(how="any").tail(min_obs_months)

    # 普通优化共同样本门禁：listwise 清理后的共同完整月不足 min_obs_months 时
    # 绝不运行普通 MV/NCO/RP/HRP；tail 不会把不足 120 的样本补齐。
    common_history_ok = len(monthly) >= min_obs_months

    # 单标的年化收益/波动/夏普（散点图用）：口径由调用方决定（见 build_asset_scatter_stats）
    assets = build_asset_scatter_stats(monthly, name_fn)

    return OptimizationMarketUniverse(
        closes=closes,
        rep_map=rep_map,
        rep_universe=rep_universe,
        monthly_all=monthly_all,
        hist_len=hist_len,
        gated_cols=gated_cols,
        dropped_hist=dropped_hist,
        dropped_crypto=dropped_crypto,
        closes_gated=closes_gated,
        monthly=monthly,
        common_history_ok=common_history_ok,
        assets=assets,
    )
