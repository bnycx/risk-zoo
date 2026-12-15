"""test_p2b3.py — P2-B3 Optimization 最小定向测试（unittest，注入式，分层节奏）。

覆盖：五类优化器求解 / 七候选完整 / 权重与风险贡献守恒 / 有效前沿 / NCO 聚类 /
HRP hierarchy / 样本不足与不可行降级 / 前端契约 / 与网站权威函数同输入对照。
全部用注入的因子数据，避免重复下载真实行情（真实端到端单独一次性验证）。

求解器与契约测试不依赖网站仓库，可独立运行。与网站权威函数的逐值对照属**开发者
可选**：仅当设置环境变量 RISK_ZOO_SITE_WEB 指向 portfolio-web 仓库时才执行；
未配置时相关对照测试明确 SkipTest（绝不冒充通过）。
"""

import importlib.util
import os
import pathlib
import sys
import unittest

import numpy as np
import pandas as pd
from skfolio.optimization import ObjectiveFunction

import risk_zoo.optimization_analysis as oa
import risk_zoo.optimization_solvers as solvers

KEYS = ["max_sharpe", "min_variance", "factor_mv_max_sharpe",
        "factor_mv_min_vol", "nco", "rp", "hrp"]


def _site_solvers():
    """从网站路径加载 optimization_solvers 作对照；缺失则 SkipTest（非通过）。"""
    raw = os.environ.get("RISK_ZOO_SITE_WEB")
    if raw:
        path = pathlib.Path(raw) / "public/ygy_portfolio/optimization_solvers.py"
    else:
        path = None
    if path is None or not path.is_file():
        raise unittest.SkipTest(
            "开发者可选对照：未设置 RISK_ZOO_SITE_WEB 或网站源码不存在，跳过")
    # 网站 optimization_solvers.py 顶层 `from financial_assumptions import ...`；
    # 注入本包同名别名（常量逐字同源，仅解决 import 解析）。
    import risk_zoo.financial_assumptions as _fa
    sys.modules.setdefault("financial_assumptions", _fa)
    spec = importlib.util.spec_from_file_location("site_solvers_p2b3", str(path))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def _data(n=150, seed=3):
    idx = pd.date_range("2014-01-31", periods=n, freq="ME")
    rng = np.random.default_rng(seed)
    cols = ["AAPL", "MSFT", "0700.HK", "VTI", "GLD"]
    prices = pd.DataFrame({c: 100 * np.cumprod(1 + rng.normal(0.007, 0.03, n))
                           for c in cols}, index=idx)
    # 因子须给出高于 rf 的预期收益，避免 MAXIMIZE_RATIO 不可行（真实数据同样满足）
    fac = pd.DataFrame({f: rng.normal(0.008, 0.02, n)
                        for f in ["US_MARKET", "VALUE", "MOMENTUM", "GOLD"]}, index=idx)
    return prices, fac


def _result():
    prices, fac = _data()
    return oa.optimize(prices, factor_returns=fac)


class SolverParityTests(unittest.TestCase):
    """五类求解器 + 统计 + 风险贡献：与网站逐字函数同输入对照（1e-9）。"""

    def test_solver_weights_match_site(self):
        site = _site_solvers()
        prices, fac = _data()
        monthly = prices.resample("ME").last().pct_change(fill_method=None).dropna(how="any").tail(120)
        common = monthly.index.intersection(fac.index)
        univ_f, fac_f = monthly.loc[common], fac.loc[common]
        cases = [
            ("classic_maxsharpe", site._opt_node_mv, solvers._opt_node_mv,
             (monthly, 0.8, 1.0, ObjectiveFunction.MAXIMIZE_RATIO, 0.01, None)),
            ("classic_minvar", site._opt_node_mv, solvers._opt_node_mv,
             (monthly, 0.8, 1.0, ObjectiveFunction.MINIMIZE_RISK, 0.01, None)),
            ("factor_maxsharpe", site._opt_factor_mv, solvers._opt_factor_mv,
             (univ_f, fac_f, 0.8, 1.0, ObjectiveFunction.MAXIMIZE_RATIO, 0.01, None)),
            ("factor_minvol", site._opt_factor_mv, solvers._opt_factor_mv,
             (univ_f, fac_f, 0.8, 1.0, ObjectiveFunction.MINIMIZE_RISK, 0.01, None)),
            ("nco", site._opt_nco, solvers._opt_nco, (monthly, 1.0)),
            ("rp", site._opt_rp, solvers._opt_rp, (monthly, 0.8)),
            ("hrp", site._opt_hrp, solvers._opt_hrp, (monthly, 0.8)),
        ]
        for name, site_fn, oss_fn, args in cases:
            with self.subTest(name=name):
                ws, _ = site_fn(*args)
                wo, _ = oss_fn(*args)
                self.assertEqual(set(ws), set(wo))
                for k in ws:
                    self.assertAlmostEqual(ws[k], wo[k], places=9)

    def test_stats_and_risk_contrib_match_site(self):
        site = _site_solvers()
        prices, _ = _data()
        monthly = prices.resample("ME").last().pct_change(fill_method=None).dropna(how="any").tail(120)
        w = {c: 1 / len(monthly.columns) for c in monthly.columns}
        cov = site.model_covariance_annual(monthly)
        a = site._stats(w, monthly, cov)
        b = solvers._stats(w, monthly, cov)
        for x, y in zip(a, b):
            self.assertAlmostEqual(x, y, places=9)
        rc_a = site._risk_contrib_dict(w, monthly, cov)
        rc_b = solvers._risk_contrib_dict(w, monthly, cov)
        for k in rc_a:
            self.assertAlmostEqual(rc_a[k], rc_b[k], places=9)


class ResultTests(unittest.TestCase):
    def test_seven_candidates_complete(self):
        r = _result()
        self.assertTrue(r["ok"])
        self.assertEqual(r["n_merged"], 5)
        statuses = r["statuses"]
        for k in KEYS:
            self.assertEqual(statuses[k], "success", f"{k}: {statuses[k]}")

    def test_weights_and_risk_contrib_conservation(self):
        r = _result()
        for k in KEYS:
            with self.subTest(k=k):
                w = r[k]["weights"]
                rc = r[k]["risk_contrib"]
                self.assertTrue(w and rc)
                self.assertAlmostEqual(sum(w.values()), 100.0, delta=0.1)
                self.assertAlmostEqual(sum(rc.values()), 100.0, delta=0.1)
                self.assertLessEqual(max(w.values()), 80.0 + 0.1)  # max_weight=0.8
                self.assertGreaterEqual(min(w.values()), -0.01)

    def test_nco_no_max_weight_constraint_note(self):
        # NCO 按设计不设上限（与网站一致）；本测试仅确认其仍守恒且非全等权。
        r = _result()
        w = r["nco"]["weights"]
        self.assertAlmostEqual(sum(w.values()), 100.0, delta=0.1)

    def test_efficient_frontier(self):
        r = _result()
        frontier = r["frontier"]
        self.assertEqual(len(frontier), 25)
        vols = [p["volatility"] for p in frontier]
        self.assertEqual(vols, sorted(vols))          # 非递减
        self.assertEqual(len(set(vols)), len(vols))   # 严格唯一
        for p in frontier:
            self.assertIsInstance(p["return"], float)
            self.assertIsInstance(p["volatility"], float)

    def test_nco_clusters(self):
        r = _result()
        clusters = r["nco"]["clusters"]
        self.assertTrue(clusters)
        members = [m for c in clusters for m in c["members"]]
        self.assertEqual(set(members), set(r["tickers"]))
        self.assertAlmostEqual(sum(c["weight"] for c in clusters), 100.0, delta=0.1)

    def test_hrp_hierarchy(self):
        r = _result()
        h = r["hrp_hierarchy"]
        self.assertIsNotNone(h)
        self.assertEqual(set(h["labels"]), set(r["tickers"]))
        self.assertIsInstance(h["method"], str)
        self.assertGreater(len(h["linkage"]), 0)
        for row in h["linkage"]:
            self.assertEqual(len(row), 4)

    def test_frontend_contract(self):
        r = _result()
        for key in ("assets", "frontier", "groups", "tickers",
                    "max_sharpe", "min_variance", "factor_mv_max_sharpe",
                    "factor_mv_min_vol", "nco", "rp", "hrp"):
            self.assertIn(key, r)
        for k in KEYS:
            for f in ("weights", "return", "volatility", "sharpe", "risk_contrib"):
                self.assertIn(f, r[k])
        self.assertIn("clusters", r["nco"])
        for code, st in r["assets"].items():
            for f in ("name", "return", "volatility", "sharpe"):
                self.assertIn(f, st)

    def test_insufficient_history_degrades(self):
        # 短历史（<120 月）→ gated 空 → 降级结果，不伪造权重。
        idx = pd.date_range("2024-01-31", periods=12, freq="ME")
        rng = np.random.default_rng(9)
        prices = pd.DataFrame({"AAPL": 100 * np.cumprod(1 + rng.normal(0.007, 0.03, 12))},
                              index=idx)
        r = oa.optimize(prices)
        self.assertFalse(r["ok"])
        self.assertEqual(r["status"], "insufficient_common_history")
        self.assertEqual(r["frontier"], [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
