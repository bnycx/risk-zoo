"""生产金融假设的唯一权威来源。

本模块只定义年化 / 月频无风险利率两个常量，供所有生产计算单向导入：
  - 风险分析（日频 risk_metrics → skfolio 传年化值）；
  - 优化求解器（月频 MeanRisk 传月频值）；
  - 优化结果统计 / 单资产散点 Sharpe（年化值）；
  - OptimizationCalculationDraft 投影与参数元数据。

合同：
  - 年化值 0.03，月频值严格由年化值除以 12 派生（非复合等效月利率）；
  - 不导入 solver / endpoint / Draft / 前端模块，无业务副作用；
  - 不接数据库、KV、环境变量、Admin policy 或用户设置；不按 tier / portfolio /
    uid / 登录状态改变；不开放用户配置；
  - 生产代码不得在别处另定义同职责常量或字面量。
"""

RISK_FREE_RATE_ANNUAL = 0.03
RISK_FREE_RATE_MONTHLY = RISK_FREE_RATE_ANNUAL / 12.0

__all__ = ("RISK_FREE_RATE_ANNUAL", "RISK_FREE_RATE_MONTHLY")
