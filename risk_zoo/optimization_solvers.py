"""optimization_solvers.py — Step4 五优化器的求解器适配层。

9 个求解器适配符号自 optimize.py **物理搬迁**而来（函数体逐字节原样，不改名称、
参数、默认值、返回类型/字段、异常处理、solver 配置、归一化顺序、浮点计算顺序）：
  - OverwriteMu                  EmpiricalMu 子类：fit 后用固定预期收益覆盖 mu_
  - _opt_node_mv                 Classic MV（EmpiricalMu + LedoitWolf + MeanRisk）
  - _opt_factor_mv               因子 MV（TimeSeriesFactorModel + MeanRisk）
  - _opt_nco                     嵌套聚类优化（NestedClustersOptimization）
  - _opt_rp                      风险平价（RiskBudgeting）
  - _opt_hrp                     层次风险平价（HierarchicalRiskParity）
  - _stats                       年化收益 / 波动 / 夏普
  - _compute_efficient_frontier  有效前沿
  - _risk_contrib_dict           Euler 风险贡献分解

依赖边界：只导入上述符号真实需要的依赖；不 import optimize.py（无反向依赖、
无循环依赖）。optimize.py 模块顶层显式再导入这 9 个符号 —— 该模块级绑定是
当前调用与测试注入 seam（monkeypatch optimize._opt_* 仍然生效），不是兼容残余。
"""

import math

import numpy as np

from skfolio.moments import EmpiricalMu, LedoitWolf
from skfolio.prior import EmpiricalPrior
from skfolio.optimization import (
    MeanRisk, RiskBudgeting, HierarchicalRiskParity, NestedClustersOptimization,
    ObjectiveFunction,
)
from skfolio.measures._enums import RiskMeasure

from risk_zoo.financial_assumptions import RISK_FREE_RATE_ANNUAL, RISK_FREE_RATE_MONTHLY


class OverwriteMu(EmpiricalMu):
    """EmpiricalMu 子类：fit 后用固定「年化预期收益」数组覆盖 mu_（按 X 列序）。

    用途：普通 MV 用户收益调整（mv_expected_returns_override）。skfolio 内置的
    ``overwrite_expected_return`` 在本版本对 callable 支持有 bug（即使回传与 EmpiricalMu
    完全一致的值也会令 CLARABEL 失败），故改为子类化 EmpiricalMu、在 fit 后原地覆盖 mu_。
    沿用 skfolio 估计器框架（sklearn clone 兼容），不手搓求解器、不修改数学。

    纯 Minimum Variance（MINIMIZE_RISK）目标不使用 mu_，故收益调整对它天然无效——
    调用方在构造 min_variance 时传 EmpiricalMu() 即可，本类仅用于 max_sharpe。"""
    def __init__(self, mu_array=None):
        super().__init__()
        self.mu_array = np.asarray(mu_array, dtype=float) if mu_array is not None else None
    def fit(self, X, y=None):
        super().fit(X, y)
        # 覆盖 self.mu_ 之前，先保存模型真实估计（EmpiricalMu 样本均值）作为 baseline。
        # baseline_mu_ 与 effective（fac_dist.mu）同源：均来自同一次拟合，仅当 factor_mu_override
        # 提供时 effective 被覆盖。无 override 路径（EmpiricalMu 直接拟合）的 baseline 由调用方
        # 回退到 fac_dist.mu 读取，二者应一致，不得依赖另一份不同样本/排序的计算。
        self.baseline_mu_ = self.mu_.copy()
        if self.mu_array is not None and len(self.mu_array) == X.shape[1]:
            self.mu_ = self.mu_array.copy()
        return self


def _opt_node_mv(child_df, max_weight, gamma, objective, l2=None, mu_overwrite=None):
    """单层均值方差：样本均值 EmpiricalMu + LedoitWolf 协方差收缩。
    L2 默认 gamma×0.01；可显式传 l2 覆盖（实验用）。
    收益不做 James-Stein 收缩（ShrunkMu 强度不可调、会把异质资产收益拉向均值，
    对 10 年 ETF 数据无意义）；协方差做 LedoitWolf 收缩以稳定求解。

    mu_overwrite：可选，月度预期收益数组（按 child_df 列序，gret 为月度，须同口径）。提供时启用
    OverwriteMu 覆盖系统参考收益（普通 MV 用户收益调整）；None 时用样本均值 EmpiricalMu。
    注意：调用方传入前已将年化预期收益 ÷12 转月度（见 eff_mu_arr_monthly）。
    该覆盖只影响使用预期收益的 max_sharpe；min_variance 本就不读 mu_，不受影响。

    返回 (weights_dict, fitted_mean_risk)：第二项即产生该权重的同一次 fit 的 MeanRisk
    实例（与 _opt_factor_mv 同形），不再额外 fit、不复制、不持久化。"""
    n = child_df.shape[1]
    l2_coef = l2 if l2 is not None else gamma * 0.01
    mu_estimator = EmpiricalMu() if mu_overwrite is None else OverwriteMu(mu_overwrite)
    mr = MeanRisk(
        objective_function=objective,
        risk_measure=RiskMeasure.VARIANCE,
        prior_estimator=EmpiricalPrior(
            mu_estimator=mu_estimator,
            covariance_estimator=LedoitWolf(),
        ),
        max_weights=[max_weight] * n,
        l2_coef=l2_coef,
        risk_free_rate=RISK_FREE_RATE_MONTHLY,
    )
    mr.fit(child_df)
    return dict(zip(child_df.columns, mr.weights_)), mr


def _opt_factor_mv(child_df, factor_returns, max_weight, gamma, objective, l2=None,
                   factor_mu_override=None):
    """因子均值方差：skfolio TimeSeriesFactorModel 先验 + MeanRisk。

    因子模型：r_i(t) = B_i · f(t) + ε_i(t)
      μ = B · E[f]
      Σ = B · F · B' + D   (F=因子协方差, D=个体特质方差对角阵)
    skfolio LoadingMatrixRegression 默认 LassoCV(fit_intercept=False)，截距 α≡0
    （_time_series_factor_model.py:59,128），故上式省略 α，不是遗漏。

    loading = LoadingMatrixRegression (LassoCV, 逐资产回归因子载荷)
    factor prior = EmpiricalPrior(EmpiricalMu + LedoitWolf)
    higham=True 保证 PSD 协方差（B·F·B' + D 可能非正定）。

    与 _opt_node_mv 的区别：先验从 EmpiricalPrior 换成 TimeSeriesFactorModel，
    协方差/均值由因子模型结构化估计（减少自由参数、抗噪声），其余参数一致。

    factor_mu_override：可选，月度因子预期收益数组（按 factor_returns 列序）。
    提供时因子先验的 mu_estimator 改用 OverwriteMu 覆盖 E[f]，随后 TimeSeriesFactorModel
    经 mu = loading_matrix @ E[f] + intercepts（skfolio->_time_series_factor_model.py:382）
    自动映射到资产 μ——即「因子收益预期调整」。仅影响使用预期收益的 max_sharpe；
    min_vol 不读 mu，不受影响。None 时用样本均值 EmpiricalMu。复用现有 OverwriteMu，
    不重造求解器、不修改数学。
    """
    from skfolio.prior import TimeSeriesFactorModel
    n = child_df.shape[1]
    l2_coef = l2 if l2 is not None else gamma * 0.01
    factor_prior = EmpiricalPrior(
        mu_estimator=(OverwriteMu(factor_mu_override)
                      if factor_mu_override is not None else EmpiricalMu()),
        covariance_estimator=LedoitWolf(),
    )
    mr = MeanRisk(
        objective_function=objective,
        risk_measure=RiskMeasure.VARIANCE,
        prior_estimator=TimeSeriesFactorModel(
            higham=True,
            factor_prior_estimator=factor_prior,
        ),
        max_weights=[max_weight] * n,
        l2_coef=l2_coef,
        risk_free_rate=RISK_FREE_RATE_MONTHLY,
    )
    mr.fit(child_df, factor_returns)
    return dict(zip(child_df.columns, mr.weights_)), mr


# _enforce_max_weight（迭代 water-fill）已删除：NCO 按设计不设单标的上限，其他四法用求解器原生 max_weights，无需后处理。


def _opt_nco(child_df, gamma):
    """嵌套聚类优化：内层/外层 MeanRisk(MAXIMIZE_RATIO)。
    按既定设计<b>不设单标的上限</b>：嵌套聚类 + 簇内风险平价结构本身已抑制单一资产主导；
    且单资产簇无内层、若强加 max_weights 当簇数 > 1/max_weight 时外层不可行 → 故豁免单标的上限。
    与 ①② MV/因子MV ④ RP ⑤ HRP 不同，NCO 不传 max_weight。

    返回 (weights_dict, fitted_nested_clusters_optimization)：第二项即产生该权重的同一次
    fit 的 NestedClustersOptimization 实例（与 _opt_rp / _opt_hrp 同形），不再额外 fit、
    不复制、不持久化。cluster labels 由调用方从**同一次 fit** 的
    clustering_estimator_.labels_ 读取（纯已拟合属性，不触发重算）。"""
    n = child_df.shape[1]
    inner = MeanRisk(
        objective_function=ObjectiveFunction.MAXIMIZE_RATIO,
        prior_estimator=EmpiricalPrior(covariance_estimator=LedoitWolf()),
        risk_free_rate=RISK_FREE_RATE_MONTHLY,
    )
    outer = MeanRisk(
        objective_function=ObjectiveFunction.MAXIMIZE_RATIO,
        prior_estimator=EmpiricalPrior(covariance_estimator=LedoitWolf()),
        risk_free_rate=RISK_FREE_RATE_MONTHLY,
    )
    nco = NestedClustersOptimization(inner_estimator=inner, outer_estimator=outer)
    nco.fit(child_df)
    cols = list(child_df.columns)
    raw = np.clip(np.asarray(nco.weights_, dtype=float), 0, None)
    if raw.sum() > 0:
        raw = raw / raw.sum()
    weights = dict(zip(cols, raw))
    return weights, nco


def _opt_rp(child_df, max_weight):
    """风险平价：等风险预算 [1/n] + LedoitWolf，max_weights 生效。

    返回 (weights_dict, fitted_risk_budgeting)：第二项即产生该权重的同一次 fit 的
    RiskBudgeting 实例（与 _opt_node_mv / _opt_factor_mv 同形），不再额外 fit、不复制、不持久化。"""
    n = child_df.shape[1]
    rb = RiskBudgeting(
        risk_budget=[1.0 / n] * n,
        prior_estimator=EmpiricalPrior(covariance_estimator=LedoitWolf()),
        max_weights=[max_weight] * n,
        risk_free_rate=RISK_FREE_RATE_MONTHLY,
    )
    rb.fit(child_df)
    return dict(zip(child_df.columns, rb.weights_)), rb


def _opt_hrp(child_df, max_weight):
    """层次风险平价：max_weights 直接单层生效。

    返回 (weights_dict, fitted_hierarchical_risk_parity)：第二项即产生该权重的同一次 fit 的
    HierarchicalRiskParity 实例（与 _opt_rp 同形），不再额外 fit、不复制、不持久化。"""
    n = child_df.shape[1]
    hrp = HierarchicalRiskParity(
        prior_estimator=EmpiricalPrior(covariance_estimator=LedoitWolf()),
        max_weights=[max_weight] * n,
    )
    hrp.fit(child_df)
    return dict(zip(child_df.columns, hrp.weights_)), hrp


def portfolio_expected_return(weights, mu_effective_annual, columns=None):
    """组合预期年化收益 Σ_key w[key]·mu[key]（后端内部 0..1 年化小数）。

    M2 单一收益坐标 helper：所有展示收益（组合点 / 前沿 / 单资产）统一经此口径。
    **按资产键对齐**，不依赖 dict 插入顺序、不依赖 NumPy 数组碰巧同序、不以
    向量长度相等代替键集合一致。合同：
      - weights / mu 必须为 dict，否则 fail closed；
      - columns（正式 universe 资产列全集，可选）有重复键、或 weights 含全集之外
        的非零权重资产 → fail closed（不得默默丢弃非零权重资产）；
      - 每个非零权重键必须能在 mu 按键找到 μ（合法子空间 = weights 非零键 ⊆ mu 键），
        否则 fail closed；mu 中权重为零/缺失的键按 0 计（明确一致，不报错）；
      - 非有限权重或 μ 一律 fail closed；
      - 不重新推导 override、不读全局 mu、不乘 12、不乘 100、不回退样本均值。
    """
    if not isinstance(weights, dict) or not isinstance(mu_effective_annual, dict):
        raise ValueError("portfolio_expected_return: weights/mu 必须为 dict")
    if not weights:
        return 0.0
    universe = list(columns) if columns is not None else list(weights)
    if len(universe) != len(set(universe)):
        raise ValueError("portfolio_expected_return: columns 含重复键")
    total = 0.0
    for key, wv in weights.items():
        if not np.isfinite(wv):
            raise ValueError("portfolio_expected_return: 非有限权重 %s" % key)
        if float(wv) == 0.0:
            continue  # 零权重：mu 是否有该键都不影响结果
        if key not in mu_effective_annual:
            raise ValueError("portfolio_expected_return: 非零权重键 %s 缺 mu" % key)
        mv = mu_effective_annual[key]
        if not np.isfinite(mv):
            raise ValueError("portfolio_expected_return: 非有限收益 %s" % key)
        total += float(wv) * float(mv)
    # universe 之外的非零权重已在上面按「缺 mu」判掉（mu 只含正式 universe 键）；
    # 此处显式复核 columns 集合，防止调用方绕过 mu 键集合偷偷引入外部非零资产。
    extra_nonzero = [k for k in weights if k not in set(universe) and float(weights[k]) != 0.0]
    if extra_nonzero:
        raise ValueError("portfolio_expected_return: 权重含 universe 外非零键 %r" % extra_nonzero)
    return float(total)


def _frontier_pareto_ok(points, vol_tol=1e-10, ret_tol=1e-10):
    """前沿最小数学守卫：points 为 (vol_pct, ret_pct) 列表，已按 vol 升序去重。

    容差仅覆盖浮点噪声（内部 0..1 年化单位 1e-10）。检查有限性、vol/return 非递减、
    无被支配点（vi<=vj 且 ri>=rj 且至少一项严格改善）。失败返回 False，由调用方
    走 frontier_failed 降级，不得返回错误前沿点。"""
    scaled = [(v / 100.0, r / 100.0) for v, r in points]
    if not all(np.isfinite(v) and np.isfinite(r) for v, r in scaled):
        return False
    for i in range(1, len(scaled)):
        if scaled[i][0] < scaled[i - 1][0] - vol_tol:
            return False
        if scaled[i][1] < scaled[i - 1][1] - ret_tol:
            return False
    for i, (vi, ri) in enumerate(scaled):
        for j, (vj, rj) in enumerate(scaled):
            if i == j:
                continue
            if (vi <= vj + vol_tol and ri >= rj - ret_tol
                    and (vi < vj - vol_tol or ri > rj + ret_tol)):
                return False
    return True


def _stats(weights, rets_m, cov_annual=None, mu_effective_annual=None):
    """年化收益 / 波动 / 夏普（rf=3%）。weights: dict col->w；rets_m: 月收益 DataFrame。

    收益默认恒为组合月收益样本均值×12（历史口径不变）；提供 mu_effective_annual
    （dict col->年化小数，按 cols 对齐）时改用 wᵀmu_effective_annual —— 与求解器
    同一份有效收益向量，修复 override 生效时的求解/展示错位。波动：默认样本 std×√12；
    传入 cov_annual（年化模型协方差，列序 = rets_m.columns）时改用模型波动率
    sqrt(max(wᵀΣw, 0))，sharpe 随该波动率重算。权重按 cols 取对应子矩阵，
    保证权重顺序与协方差列序严格对齐（不依赖调用方传参顺序）。
    组合波动率为 0 时 Sharpe 无有限定义 → 返回 None（与 Risk Analysis 的
    zero_dispersion 缺失语义一致，绝不写成 0）。
    适用边界：空权重 / 权重键与 `rets_m` 列无交集 / 权重和为 0 均属防御入参；
    生产调用（step4_pipeline._compute_all_stats）对空权重已短路，非空权重键恒来自
    同一收益矩阵列且和为 1；真实求解失败以 status / 空 weights 表达，不以零值冒充。"""
    cols = [c for c in weights if c in rets_m.columns]
    if not cols:
        return 0.0, 0.0, 0.0
    w = np.array([weights[c] for c in cols], dtype=float)
    s = w.sum()
    if s == 0:
        return 0.0, 0.0, 0.0
    w = w / s
    port = rets_m[cols].dot(w)
    if mu_effective_annual is None:
        r = float(port.mean() * 12)
    else:
        r = portfolio_expected_return(dict(zip(cols, w)), mu_effective_annual, cols)
    if cov_annual is None:
        rk = float(port.std() * math.sqrt(12))
    else:
        idx = [rets_m.columns.get_loc(c) for c in cols]
        cov_sub = np.asarray(cov_annual, dtype=float)[np.ix_(idx, idx)]
        rk = math.sqrt(max(float(w @ cov_sub @ w), 0.0))
    # Sharpe = (r - rf) / σ：σ = 0 时无有限定义（超额收益非零 → ±∞；恰为 0 → 0/0），
    # 一律返回 None（站点既有缺失值语义），不得伪造成 0（会被读作“收益恰等于无风险利率”）。
    s_sharpe = (r - RISK_FREE_RATE_ANNUAL) / rk if rk > 0 else None
    return r, rk, s_sharpe


def _compute_efficient_frontier(child_df, max_weight, gamma, n_points=25, mu_overwrite=None,
                                cov_annual=None, mu_effective_annual=None):
    """经典马科维茨有效前沿（上层包络曲线），与 ① MV 最大夏普使用**完全一致**的最终资产
    收益矩阵 child_df、相同 effective_assets、相同 mv_max_weight、相同 effective_expected_returns：
    - mu_overwrite 为 None → EmpiricalMu()（系统参考收益，与 max_sharpe 无 override 时一致）；
    - 提供 mu_overwrite（月度预期收益数组，按 child_df 列序）→ OverwriteMu 覆盖（与 max_sharpe
      使用同一 eff_mu_arr_monthly，保证两者 effective_expected_returns 口径完全一致，见 P9 收尾指令 一.3
      与最终修正三：eff_mu_arr_monthly = 年化 eff_mu_arr ÷ 12，与 gret 月度同口径）。
    纯 Minimum Variance 目标（MINIMIZE_RISK）不使用 mu_，故收益调整不影响其数学（仅影响前沿点
    的位置，因前沿是 pareto 最优包络、依赖目标收益）。LedoitWolf 收缩协方差、L2(gamma×0.01)
    软正则、rf=3%。返回 [{volatility, return}, ...]（年化，按波动升序去重），供前端连成曲线。

    展示坐标：return 为 wᵀmu_effective_annual（与求解器 OverwriteMu 消费的月度 mu
    年化后同源）；mu_effective_annual 未提供时保持历史样本均值×12 口径。volatility
    用**同一条前沿共用的**年化 Ledoit-Wolf 协方差（cov_annual，未提供时在此估计一次），
    全部 n_points 个权重共用该矩阵，绝不逐点重新 fit。权重与求解过程不受该选择影响。

    点序按**未四舍五入的 LW 模型波动率**升序；展示精度（round 4 位）相同的碰撞组
    只保留 return 最高者（不保留被同风险更高收益支配的点），保证输出 volatility
    非递减且严格唯一（前端不会因重复横坐标出现竖线 / 回勾）。求解器原始候选权重与
    每组 return 均不变；仅当发生展示精度碰撞时，被支配点不进入绘图前沿。"""
    if child_df is None or child_df.shape[1] < 2:
        return []
    n = child_df.shape[1]
    l2_coef = gamma * 0.01
    mu_estimator = EmpiricalMu() if mu_overwrite is None else OverwriteMu(mu_overwrite)
    # 展示波动率的年化 Ledoit-Wolf 协方差：同一前沿只估计一次（调用方已算好则直接复用）
    if cov_annual is None:
        cov_annual = model_covariance_annual(child_df)
    try:
        mr = MeanRisk(
            objective_function=ObjectiveFunction.MINIMIZE_RISK,
            risk_measure=RiskMeasure.VARIANCE,
            prior_estimator=EmpiricalPrior(
                mu_estimator=mu_estimator,
                covariance_estimator=LedoitWolf(),
            ),
            max_weights=[max_weight] * n,
            l2_coef=l2_coef,
            risk_free_rate=RISK_FREE_RATE_MONTHLY,
            efficient_frontier_size=n_points,
        )
        mr.fit(child_df)
        pop = mr.predict(child_df)  # Population[n_points] of Portfolios
        pts = []
        for p in pop:
            w = dict(zip(child_df.columns, np.asarray(p.weights, dtype=float)))
            # 纵轴收益与 max_sharpe / 所有组合点共用同一份 mu_effective_annual；
            # 无 override 时 mu_effective_annual == gret.mean()*12，数值与父提交一致。
            r, model_rk, _ = _stats(w, child_df, cov_annual, mu_effective_annual)
            pts.append((model_rk * 100, r * 100))  # 全精度：排序 / 去重不依赖展示舍入
        # 横轴 = LW 模型波动率。展示精度（4 位小数）相同的碰撞组只保留 return 最高者，
        # 绝不保留被更高收益支配的点；输出按该精度键升序 → 非递减、严格唯一、无回勾。
        best = {}
        for vol_pct, ret_pct in pts:
            key = round(vol_pct, 4)
            if key not in best or ret_pct > best[key]:
                best[key] = ret_pct
        ordered = [(k, v) for k, v in sorted(best.items())]
        # M2 Pareto 守卫：只约束 override 生效时的新收益口径（mu_effective_annual
        # 由编排层显式传入）。无 override 的历史前沿必须逐值不变，不引入新降级。
        # 去重只覆盖展示精度碰撞，不能替代单调/支配校验；失败返回空走 frontier_failed。
        if mu_effective_annual is not None and not _frontier_pareto_ok(ordered):
            print("  ⚠️ 有效前沿 Pareto/单调守卫失败：降级为前沿不可用")
            return []
        return [{"volatility": k, "return": round(v, 4)}
                for k, v in ordered]
    except Exception as e:
        print(f"  ⚠️ 有效前沿计算失败: {e}")
        return []


def estimate_ledoit_wolf_covariance(monthly_returns):
    """月度 Ledoit-Wolf 协方差（求解前共享统计层的最小共享纯函数）。

    由 `_risk_contrib_dict` 中原有的
    ``np.asarray(LedoitWolf().fit(rets_df[cols]).covariance_)`` 原样提取而来：
    风险贡献分解与组合分析（current_valuation_outlook）**共同调用本函数**，
    绝不各起一套 Ledoit-Wolf 估计。

    参数
    ----
    monthly_returns : pandas.DataFrame
        月度简单收益（listwise 共同完整月），列为资产 / 原始证券。

    返回
    ----
    numpy.ndarray：Ledoit-Wolf 收缩后的**月度**协方差（**不年化**）。

    不接收权重、不年化、不运行 MeanRisk / 最大夏普 / 最小方差 / 有效前沿、
    不读网络 / 缓存 / env / DB、不修改入参、不捕获或吞掉异常（异常原样上抛，
    由调用方按自身 fail-closed 策略处理）。
    """
    return np.asarray(LedoitWolf().fit(monthly_returns).covariance_)


def model_covariance_annual(monthly_returns):
    """组合展示用**年化** Ledoit-Wolf 协方差（每个资产宇宙只估计一次）。

    只做「共享估计器 + ×12 年化一次」：复用 estimate_ledoit_wolf_covariance，
    不重写收缩算法、不指定 lambda、不逐组合重复 fit。组合模型波动率 =
    sqrt(max(wᵀΣ_annual w, 0))，由 _stats 按权重列序取子矩阵计算。

    估计失败返回 None —— 调用方回落样本波动率（展示降级），不阻塞优化主链。
    """
    try:
        return estimate_ledoit_wolf_covariance(monthly_returns) * 12.0
    except Exception as e:
        print(f"  ⚠️ Ledoit-Wolf 展示协方差估计失败（回落样本波动率）: {e}")
        return None


def _risk_contrib_dict(weights, rets_df, cov=None):
    """风险贡献归一化占比（占组合总波动比例），对齐 weights 的 keys。返回 {col: rc}（Σrc=1）。

    基于协方差 Σ 的 Euler 分解：绝对风险贡献 ARC_i = w_i·(Σw)_i / σ_p，
    σ_p = sqrt(wᵀΣw) 为组合总波动，Σ ARC_i = σ_p；本函数返回归一化占比
    RC_i = ARC_i / σ_p = w_i·(Σw)_i / (wᵀΣw)，故 Σ RC_i = 1。
    占比与协方差单位无关（月/年尺度同比例缩放），故直接用月度 LedoitWolf 即可，
    与月度 LedoitWolf 协方差估算口径一致。
    边界：生产调用（step4_pipeline._compute_risk_contribs）中 weights 键恒来自
    rets_df 同一次求解的列集；len(cols)<2 只在单资产（RC=1 正确）或异常入参下
    触发，均分返回是防御值，不改变正常多资产的 Euler 分解公式。"""
    cols = [c for c in weights if c in rets_df.columns]
    if len(cols) < 2:
        return {c: 1.0 / max(len(weights), 1) for c in weights}
    w = np.array([weights[c] for c in cols], dtype=float)
    s = w.sum()
    if s <= 0:
        return {c: 0.0 for c in weights}
    w = w / s
    try:
        if cov is None:
            cov = estimate_ledoit_wolf_covariance(rets_df[cols])
        else:
            cov = np.asarray(cov)
        port_var = float(w @ cov @ w)
        if port_var <= 0:
            return {c: 0.0 for c in weights}
        rc = w * (cov @ w) / port_var
        return {c: float(rc[i]) for i, c in enumerate(cols)}
    except Exception:
        return {c: 0.0 for c in weights}
