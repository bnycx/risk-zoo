"""risk_metrics.py — 日频风险指标纯计算层（下跌侧 / 上涨侧方向分离）。

职责边界（本轮）：
  - 只做「单标的日频价格序列 → 风险指标 dict」的纯数学；
  - 无 I/O、无缓存、无数据库、无网络、无日志、无全局可变状态；
  - 不读持仓、不读 representative 映射、不读 market_cache、不调用 fetch_closes；
  - 不决定 HTTP 状态码，不定义产品样本门槛（见 min_observations 说明）。

复用边界（口径与库的对应关系）：
  - 日波动率 / 下行偏差 / 最差单日 / 最大回撤 / 偏度 / 峰度 / 历史 VaR / 历史 CVaR
    **复用**已 pin 的 skfolio==0.20.1 `skfolio.measures`，不重复实现。
  - 历史 VaR = `skm.value_at_risk(returns, beta)`：nearest-rank（ceil）序统计量，
    不做分位插值；返回 `-returns[ik]`，即「正损失」口径。**不做非负截断**——
    全正收益样本返回负值（表示无损失），这是库的原始语义，不在本层改写。
  - 历史 CVaR = `skm.cvar(returns, beta)`：Rockafellar–Uryasev 分数尾公式；
    尾部概率质量 k=(1-beta)·N 非整数时，边界序统计量按小数权重计入，
    与「所有低于插值分位点的完整观测均值」不等价。
  - 右尾（VIX）= 线性插值分位 + 右尾均值，**保持**本文件 `_quantile` / `_tail`
    实现；右尾不是损失指标，不改用 VaR / CVaR。
  - 典型日涨跌幅 `typical_daily_move` = median(|r|)：纯描述性尺度，
    不减均值、不减中位数、不乘 1.4826、不年化。
  - 最大上冲（maximum drawup）库无对应函数（只有 drawdown），由 _max_drawup 补足。
  - 最大回撤区间（峰值日期 / 谷底日期 / 自然日跨度）库无对应函数，由
    _maximum_drawdown_period 在同一次扫描里定位；**数值权威仍是 skm.max_drawdown**，
    区间隐含回撤与它不一致即整行降级（reason=drawdown_period_mismatch），
    绝不静默返回不匹配区间。

方向语义（不得混用）：
  - 下跌侧 = compute_downside_risk：尾部在左，输出「正损失幅度」（VaR / ES / 回撤）。
  - 上涨侧 = compute_upside_risk：尾部在右，输出「上冲分位 / 右尾均值 / 上冲幅度」；
    **绝不出现 VaR / drawdown 命名**（VIX 的右尾不是损失指标）。
  - 3σ 双向一律以 0% 为中心，不加平均收益修正。

返回值契约（两函数同构）：
  {"status": "ok" | "insufficient_data", "reason": <str|None>,
   "observations": <int>, "as_of": <ISO 日期 str>, <指标键>: <float|int>}
  - status=insufficient_data 时全部指标键为 None（不返回 NaN/Inf，不伪造 0 风险）；
  - 输入非法抛 RiskMetricInputError（ValueError 子类，带稳定 reason 码）。
"""
from __future__ import annotations

import math
from datetime import date, datetime
from typing import Any, List, Sequence, Tuple

import numpy as np
from skfolio import BasePortfolio
from skfolio import measures as skm

from risk_zoo.financial_assumptions import RISK_FREE_RATE_ANNUAL

TRADING_DAYS_PER_YEAR = 252          # 与仓库既有 252 交易日/年约定一致
DOWNSIDE_TARGET = 0.0                # 下行偏差目标收益：0%（不用均值）
THREE_SIGMA_MULTIPLIER = 3.0
LOWER_TAIL_95_CONFIDENCE = 0.95      # 95% 置信 → 左尾 5%（skm.value_at_risk / cvar 的 beta）
LOWER_TAIL_99_CONFIDENCE = 0.99      # 99% 置信 → 左尾 1%
UPPER_TAIL_95_QUANTILE = 0.95
UPPER_TAIL_99_QUANTILE = 0.99
PEARSON_KURTOSIS_BASELINE = 3.0      # skfolio.kurtosis 返回 Pearson，超额 = Pearson - 3
# 区间定位与 skm.max_drawdown 的浮点一致性容差（对 [0,1] 小数绝对比较；
# 两条路径都由同一价格序列出发，实测残差 ~1e-16，1e-9 只用于捕获真实不一致）。
DRAWDOWN_PERIOD_TOLERANCE = 1e-9
STATUS_OK = "ok"
STATUS_INSUFFICIENT = "insufficient_data"

DOWNSIDE_KEYS: Tuple[str, ...] = (
    # 年化总回报 / 年化夏普比率：基于同一份已清洗日收益构造的同一个 skfolio
    # BasePortfolio 对象产出（cumulative_returns 复利终值 + annualized_sharpe_ratio）。
    "annualized_total_return",
    "annualized_sharpe_ratio",
    "daily_volatility",
    "annualized_volatility",
    "daily_downside_deviation",
    "annualized_downside_deviation",
    "typical_daily_move",
    "historical_var_95",
    "historical_var_99",
    "cvar_95",
    "cvar_99",
    "three_sigma_down_count",
    "three_sigma_down_frequency",
    "worst_daily_return",
    "maximum_drawdown",
    "maximum_drawdown_peak_date",
    "maximum_drawdown_trough_date",
    "maximum_drawdown_duration_days",
    "skewness",
    "excess_kurtosis",
)

UPSIDE_KEYS: Tuple[str, ...] = (
    "daily_volatility",
    "annualized_volatility",
    "typical_daily_move",
    "upward_quantile_95",
    "upward_quantile_99",
    "upper_tail_mean_95",
    "upper_tail_mean_99",
    "three_sigma_up_count",
    "three_sigma_up_frequency",
    "best_daily_return",
    "maximum_drawup",
    "skewness",
    "excess_kurtosis",
)


class RiskMetricInputError(ValueError):
    """非法输入。reason 为稳定机器码；本层不决定 HTTP 状态码。"""

    def __init__(self, reason: str, detail: str) -> None:
        super().__init__("%s: %s" % (reason, detail))
        self.reason = reason


def _iso_day(value: Any) -> str:
    """日期 → ISO YYYY-MM-DD。字符串必须是 ISO（不做猜测式解析，避免静默错序）。"""
    if isinstance(value, datetime) or isinstance(value, date):
        return value.strftime("%Y-%m-%d")
    text = str(value)
    if len(text) != 10 or text[4] != "-" or text[7] != "-":
        raise RiskMetricInputError("invalid_date", "期望 ISO YYYY-MM-DD，收到 %r" % (value,))
    return text


def _validated(prices: Sequence[Any], dates: Sequence[Any]) -> Tuple[np.ndarray, List[str]]:
    """输入校验 + 拷贝。顺序：空 → 长度 → 日期序 → 数值 → 有限 → 正价。"""
    if prices is None or dates is None:
        raise RiskMetricInputError("empty_series", "prices 与 dates 均为必填")
    price_raw = list(prices)
    date_raw = list(dates)
    if len(price_raw) != len(date_raw):
        raise RiskMetricInputError(
            "length_mismatch", "prices=%d dates=%d" % (len(price_raw), len(date_raw)))
    if not price_raw:
        raise RiskMetricInputError("empty_series", "价格序列为空")
    days = [_iso_day(d) for d in date_raw]
    for index in range(1, len(days)):
        if days[index] == days[index - 1]:
            raise RiskMetricInputError("duplicate_dates", days[index])
        if days[index] < days[index - 1]:
            raise RiskMetricInputError(
                "unsorted_dates", "%s 早于 %s" % (days[index], days[index - 1]))
    try:
        values = np.array([float(v) for v in price_raw], dtype=float)
    except (TypeError, ValueError):
        raise RiskMetricInputError("non_numeric_price", "价格必须可转 float")
    if not np.all(np.isfinite(values)):
        raise RiskMetricInputError("non_finite_price", "价格含 NaN 或 inf")
    if np.any(values <= 0.0):
        raise RiskMetricInputError("non_positive_price", "价格必须严格大于 0")
    return values, days


def _daily_returns(values: np.ndarray) -> np.ndarray:
    """每日简单收益 r_t = P_t / P_(t-1) - 1（非对数收益；首日无收益）。"""
    return values[1:] / values[:-1] - 1.0


def _gate(observations: int, min_observations: Any) -> Any:
    """样本门槛判定。返回 None 或稳定 reason 码。

    min_observations 默认 None = 只要求数学最小量（ddof=1 与分位都需 >= 2 个收益）。
    仓库当前不存在「日频风险最小样本」惯例，故本层**不预设产品门槛**；
    调用方须显式传入产品裁决值，本层不发明数字。
    """
    if observations < 2:
        return "insufficient_returns"
    if min_observations is not None and observations < int(min_observations):
        return "below_min_observations"
    return None


def _dispersion_tolerance(returns: np.ndarray) -> float:
    """零离散判定的机器精度容忍（仅用于识别退化分布，不是业务波动率门槛）。

    scale = max(1.0, |mean(r)|)；tolerance = eps * scale，eps = 2.22e-16。

    取 eps 而非 sqrt(eps)：后者（≈1.49e-8）会把日 σ 只有 1e-9 的真实低波动序列
    误判成退化。本判据只在「σ 已落到浮点分辨率以下」时成立，因此恒定收益率序列
    （数学上 σ=0，浮点残留 ~1e-16）会被识别，而任何真实变化都不会。
    """
    scale = max(1.0, abs(float(np.mean(returns))))
    return float(np.finfo(float).eps) * scale


def _is_degenerate_dispersion(returns: np.ndarray, sigma: float) -> bool:
    """分布是否退化为零离散（σ 落在机器精度内 → 偏度 / 峰度数学上不可定义）。

    普通下行函数与 VIX 上行函数**共用本函数**，保证两条路径判定逐字一致。
    只判断退化，不改变 σ 的计算、ddof 或任何指标公式。
    """
    return sigma <= _dispersion_tolerance(returns)


def _blank(keys: Tuple[str, ...], reason: str, observations: int, as_of: str) -> dict:
    """数据不足的统一形状：指标键全部 None（绝不填 0 / NaN 冒充结果）。"""
    result = {
        "status": STATUS_INSUFFICIENT,
        "reason": reason,
        "observations": int(observations),
        "as_of": as_of,
    }
    for key in keys:
        result[key] = None
    return result


def _finalize(row: dict, keys: Tuple[str, ...], observations: int, as_of: str) -> dict:
    """组装成功结果；任一指标非有限 → 降级为 insufficient（不外泄 NaN/Inf）。"""
    for key in keys:
        value = row[key]
        if isinstance(value, float) and not math.isfinite(value):
            return _blank(keys, "non_finite_result", observations, as_of)
    result = {
        "status": STATUS_OK,
        "reason": None,
        "observations": int(observations),
        "as_of": as_of,
    }
    for key in keys:
        result[key] = row[key]
    return result


def _quantile(returns: np.ndarray, q: float) -> float:
    """线性插值分位（numpy method="linear"，与 pandas.quantile 默认一致）。

    刻意不用 skfolio.value_at_risk：它取 ceil 序统计量、不做插值。
    """
    return float(np.quantile(returns, q, method="linear"))


def _tail(returns: np.ndarray, threshold: float, upper: bool) -> np.ndarray:
    """尾部切片：upper=True 取 >= threshold，否则取 <= threshold。"""
    return returns[returns >= threshold] if upper else returns[returns <= threshold]


def _max_drawdown(returns: np.ndarray) -> float:
    """价格口径最大回撤（正损失幅度）。

    复用 skfolio：在收益前补一个 0 收益，使财富指数从基准价 P0 起算，
    running peak 因此包含 P0 本身（否则首日相对 P0 的回撤会被漏掉）。
    """
    wealth_input = np.concatenate((np.zeros(1, dtype=float), returns))
    drawdowns = skm.get_drawdowns(wealth_input, compounded=True)
    return float(skm.max_drawdown(drawdowns))


def _maximum_drawdown_period(values: np.ndarray, days: List[str]) -> dict:
    """定位最大回撤区间（峰值日期 / 谷底日期 / 自然日跨度）。数值权威仍是 skfolio。

    与 `_max_drawdown` 共用同一份已校验价格序列（同一个 values），单趟 O(n) 扫描，
    不构造 drawdowns 数组、不调用 pandas、不再请求数据。

    区间规则（唯一、稳定，重复值不产生不确定区间）：
      - running peak 用 `>=` 推进 → 重复峰值取「进入本次回撤前最后一次处于高位」
        的日期，持续时间不被高位横盘拉长；
      - 最深回撤用 `>` 推进 → 重复最深谷值取「第一次到达该最深值」的日期，谷底
        横盘不计入下跌持续期；
      - 无有效回撤（单调上涨 / 最大回撤为 0）→ 三字段均 None，由调用方原样透出。

    `implied_drawdown` 是本函数隐含的回撤数值，只用于调用方与 skm.max_drawdown
    的交叉校验（不一致必须失败，绝不静默返回不匹配区间），不属于指标契约字段。
    """
    best = 0.0
    peak_index = 0
    peak_value = float(values[0])
    best_peak_index = -1
    trough_index = -1
    for index in range(1, values.size):
        value = float(values[index])
        if value >= peak_value:          # 含相等：峰值日期取最后一次
            peak_value = value
            peak_index = index
            continue
        drawdown = 1.0 - value / peak_value
        if drawdown > best:              # 严格大于：最深谷值取第一次
            best = drawdown
            best_peak_index = peak_index
            trough_index = index
    if trough_index < 0 or best <= 0.0:
        return {"maximum_drawdown_peak_date": None,
                "maximum_drawdown_trough_date": None,
                "maximum_drawdown_duration_days": None,
                "implied_drawdown": 0.0}
    span = (date.fromisoformat(days[trough_index])
            - date.fromisoformat(days[best_peak_index])).days
    return {"maximum_drawdown_peak_date": days[best_peak_index],
            "maximum_drawdown_trough_date": days[trough_index],
            "maximum_drawdown_duration_days": int(span),
            "implied_drawdown": best}


def _max_drawup(values: np.ndarray) -> float:
    """最大上冲 max(P_t / min_{s<=t} P_s - 1)（正幅度）。

    skfolio 只有 drawdown 无 drawup，故本层补足；按价格水平序列直接计算。
    """
    running_min = np.minimum.accumulate(values)
    return float(np.max(values / running_min - 1.0))


def _annualized_growth(returns: np.ndarray, days: List[str]) -> Tuple[Any, Any]:
    """在同一份已清洗日收益上构造**一个** skfolio BasePortfolio，同时产出：

      - annualized_total_return：取该对象 compounded 财富指数末值 wealth_end，
        再按 wealth_end ** (252 / N) - 1 做最小年化转换（252 复用现有常量，
        N = 实际收益观测数 = portfolio.n_observations）；复利累计本身由 skfolio
        的 cumulative_returns 完成，本层不重写 cumprod。
      - annualized_sharpe_ratio：直接读同一对象的 annualized_sharpe_ratio 属性，
        本层不实现 mean / std / sqrt(252) 或任何 Sharpe 公式。

    annualized_factor=252、risk_free_rate=RISK_FREE_RATE_ANNUAL（年化，单一真源
    financial_assumptions）显式传入。skfolio 的 RatioMeasure
    以 standard_deviation(biased=False, ddof=1) 为分母；零波动时属性返回 nan，
    统一转 None 由前端显示「—」，绝不伪装成 0。
    """
    portfolio = BasePortfolio(
        returns=returns,
        observations=days[1:],          # 收益观测数 = 价格数-1，与 returns 逐项对齐
        annualized_factor=TRADING_DAYS_PER_YEAR,
        risk_free_rate=RISK_FREE_RATE_ANNUAL,
        compounded=True,                # 财富指数从 1.0 起算，末值即复利终值
    )
    observations = int(portfolio.n_observations)
    wealth = portfolio.cumulative_returns
    finite_wealth = wealth[np.isfinite(wealth)]
    wealth_end = float(finite_wealth[-1]) if finite_wealth.size else float("nan")
    if (not math.isfinite(wealth_end)) or wealth_end <= 0.0 or observations <= 0:
        total_return = None
    else:
        candidate = wealth_end ** (TRADING_DAYS_PER_YEAR / observations) - 1.0
        total_return = candidate if math.isfinite(candidate) else None

    sharpe = portfolio.annualized_sharpe_ratio
    sharpe_value = float(sharpe)
    sharpe_ratio = sharpe_value if math.isfinite(sharpe_value) else None
    return total_return, sharpe_ratio


def compute_downside_risk(prices: Sequence[Any], dates: Sequence[Any],
                          *, min_observations: Any = None) -> dict:
    """下跌侧风险指标（普通标的）。prices/dates 按日期升序，逐日对齐。

    口径：r_t = P_t/P_(t-1)-1；σ_daily = 样本标准差(ddof=1)；
    年化 × sqrt(252)；下行偏差以 0% 为目标、分母取全部 N 个收益；
    VaR / CVaR 直接复用 skfolio（nearest-rank 序统计量 / RU 分数尾公式，
    beta=0.95/0.99），不做分位插值、不做非负截断；
    typical_daily_move = median(|r|)，不减均值、不年化；
    3σ 条件为 r_t < -3σ_daily（以 0 为中心，不加均值）；3σ 频率的分母是
    observations = 日收益数 = 价格数−1（前端样本列的「日收益 N 个」），非年化；
    最大回撤区间（峰值日期 / 谷底日期 / 自然日跨度）由同一份价格序列独立定位，
    但 maximum_drawdown 数值仍以 skfolio 为唯一权威，两者不一致即整行失败。
    """
    values, days = _validated(prices, dates)
    returns = _daily_returns(values)
    observations = int(returns.size)
    as_of = days[-1]
    reason = _gate(observations, min_observations)
    if reason is not None:
        return _blank(DOWNSIDE_KEYS, reason, observations, as_of)
    sigma = float(skm.standard_deviation(returns, biased=False))   # ddof=1
    if _is_degenerate_dispersion(returns, sigma):
        return _blank(DOWNSIDE_KEYS, "zero_dispersion", observations, as_of)
    maximum_drawdown = _max_drawdown(returns)
    period = _maximum_drawdown_period(values, days)
    if abs(period["implied_drawdown"] - maximum_drawdown) > DRAWDOWN_PERIOD_TOLERANCE:
        return _blank(DOWNSIDE_KEYS, "drawdown_period_mismatch", observations, as_of)
    downside = float(skm.semi_deviation(
        returns, min_acceptable_return=DOWNSIDE_TARGET, biased=True))   # 分母 = N
    breaches = int(np.count_nonzero(returns < -THREE_SIGMA_MULTIPLIER * sigma))
    annualizer = math.sqrt(TRADING_DAYS_PER_YEAR)
    # 年化总回报 / 年化夏普：复用上面这份已校验、已通过门槛与退化检查的同一份 returns。
    # 退化分支已在上方 _blank 返回，零波动不会被算成 wealth_end=1 → total_return=0。
    total_return, sharpe_ratio = _annualized_growth(returns, days)
    row = {
        "annualized_total_return": total_return,
        "annualized_sharpe_ratio": sharpe_ratio,
        "daily_volatility": sigma,
        "annualized_volatility": sigma * annualizer,
        "daily_downside_deviation": downside,
        "annualized_downside_deviation": downside * annualizer,
        "typical_daily_move": float(np.median(np.abs(returns))),
        "historical_var_95": float(skm.value_at_risk(
            returns, beta=LOWER_TAIL_95_CONFIDENCE)),
        "historical_var_99": float(skm.value_at_risk(
            returns, beta=LOWER_TAIL_99_CONFIDENCE)),
        "cvar_95": float(skm.cvar(returns, beta=LOWER_TAIL_95_CONFIDENCE)),
        "cvar_99": float(skm.cvar(returns, beta=LOWER_TAIL_99_CONFIDENCE)),
        "three_sigma_down_count": breaches,
        "three_sigma_down_frequency": breaches / observations,
        "worst_daily_return": -float(skm.worst_realization(returns)),
        "maximum_drawdown": maximum_drawdown,
        "maximum_drawdown_peak_date": period["maximum_drawdown_peak_date"],
        "maximum_drawdown_trough_date": period["maximum_drawdown_trough_date"],
        "maximum_drawdown_duration_days": period["maximum_drawdown_duration_days"],
        "skewness": float(skm.skew(returns)),  # population-moment skewness: m3 / m2**1.5 with denominator N; no Fisher–Pearson G1 small-sample adjustment
        "excess_kurtosis": float(skm.kurtosis(returns)) - PEARSON_KURTOSIS_BASELINE,
    }
    return _finalize(row, DOWNSIDE_KEYS, observations, as_of)


def compute_upside_risk(prices: Sequence[Any], dates: Sequence[Any],
                        *, min_observations: Any = None) -> dict:
    """上涨侧（右尾）指标，供波动率指数等「上冲」语义使用。

    口径：Q_95%/Q_99% 为线性插值分位；右尾均值为 returns >= Q 的平均；
    typical_daily_move = median(|r|)（与下行侧同一定义）；
    3σ 条件为 r_t > +3σ_daily（以 0 为中心，不加均值）；3σ 频率的分母是
    observations = 日收益数 = 价格数−1（前端样本列的「日收益 N 个」），非年化；
    最大上冲取价格水平序列的 max(P_t / min_{s<=t} P_s - 1)。
    本函数输出中不含任何 VaR / CVaR / drawdown 命名——右尾不是损失指标。
    """
    values, days = _validated(prices, dates)
    returns = _daily_returns(values)
    observations = int(returns.size)
    as_of = days[-1]
    reason = _gate(observations, min_observations)
    if reason is not None:
        return _blank(UPSIDE_KEYS, reason, observations, as_of)
    sigma = float(skm.standard_deviation(returns, biased=False))   # ddof=1
    if _is_degenerate_dispersion(returns, sigma):
        return _blank(UPSIDE_KEYS, "zero_dispersion", observations, as_of)
    q95 = _quantile(returns, UPPER_TAIL_95_QUANTILE)
    q99 = _quantile(returns, UPPER_TAIL_99_QUANTILE)
    tail95 = _tail(returns, q95, upper=True)
    tail99 = _tail(returns, q99, upper=True)
    if tail95.size == 0 or tail99.size == 0:
        return _blank(UPSIDE_KEYS, "empty_tail", observations, as_of)
    breaches = int(np.count_nonzero(returns > THREE_SIGMA_MULTIPLIER * sigma))
    annualizer = math.sqrt(TRADING_DAYS_PER_YEAR)
    row = {
        "daily_volatility": sigma,
        "annualized_volatility": sigma * annualizer,
        "typical_daily_move": float(np.median(np.abs(returns))),
        "upward_quantile_95": q95,
        "upward_quantile_99": q99,
        "upper_tail_mean_95": float(tail95.mean()),
        "upper_tail_mean_99": float(tail99.mean()),
        "three_sigma_up_count": breaches,
        "three_sigma_up_frequency": breaches / observations,
        "best_daily_return": float(np.max(returns)),
        "maximum_drawup": _max_drawup(values),
        "skewness": float(skm.skew(returns)),  # population-moment skewness: m3 / m2**1.5 with denominator N; no Fisher–Pearson G1 small-sample adjustment
        "excess_kurtosis": float(skm.kurtosis(returns)) - PEARSON_KURTOSIS_BASELINE,
    }
    return _finalize(row, UPSIDE_KEYS, observations, as_of)
