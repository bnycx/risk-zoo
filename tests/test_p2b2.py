"""test_p2b2.py — P2-B2 Risk Analysis 最小定向测试（unittest，注入式无网络）。

覆盖：正常风险指标 / VaR-CVaR / 最大回撤及区间 / Sharpe 与 rf / VIX 上行 /
样本不足降级 / 多币种资产 / 前端契约。

数学指标测试不依赖网站仓库，可独立运行。与网站权威函数的逐值对照属**开发者可选**：
仅当设置环境变量 RISK_ZOO_SITE_WEB 指向 portfolio-web 仓库时才执行；未配置时
相关对照测试明确 SkipTest（绝不冒充通过）。
"""

import importlib.util
import math
import os
import pathlib
import sys
import unittest
from datetime import date

import numpy as np
import pandas as pd

import risk_zoo.risk_metrics as rm
import risk_zoo.risk_analysis as ra


def _site_web_dir():
    """开发者可选的网站仓库路径（环境变量），未配置返回 None。"""
    raw = os.environ.get("RISK_ZOO_SITE_WEB")
    return pathlib.Path(raw) if raw else None


def _site_rm():
    """从网站路径加载 risk_metrics 作同输入对照；缺失则 SkipTest（非通过）。"""
    root = _site_web_dir()
    if root is None:
        raise unittest.SkipTest(
            "开发者可选对照：未设置 RISK_ZOO_SITE_WEB，跳过网站源码对照")
    path = root / "risk_metrics.py"
    if not path.is_file():
        raise unittest.SkipTest(
            f"开发者可选对照：网站源码不存在 {path}，跳过")
    # 网站 risk_metrics.py 顶层 `from financial_assumptions import ...`；
    # 本包已改为 risk_zoo.financial_assumptions，加载网站模块前注入同名别名
    # （两者常量逐字同源，仅解决 import 解析，不改数学）。
    import risk_zoo.financial_assumptions as _fa
    sys.modules.setdefault("financial_assumptions", _fa)
    spec = importlib.util.spec_from_file_location("site_risk_metrics", str(path))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _series(n=900, seed=7):
    rng = np.random.default_rng(seed)
    prices = (100 * np.cumprod(1 + rng.normal(0.0003, 0.011, n))).tolist()
    dates = [d.strftime("%Y-%m-%d") for d in pd.bdate_range("2022-01-03", periods=n)]
    return prices, dates


class MathParityTests(unittest.TestCase):
    """与网站权威函数同输入逐值对比（容差 1e-12，不放宽）。"""

    def test_downside_all_keys_match_site(self):
        site = _site_rm()
        prices, dates = _series()
        a = site.compute_downside_risk(prices, dates)
        b = rm.compute_downside_risk(prices, dates)
        for k in site.DOWNSIDE_KEYS:
            x, y = a[k], b[k]
            ok = (x == y) or (isinstance(x, float) and isinstance(y, float)
                              and abs(x - y) < 1e-12)
            self.assertTrue(ok, f"{k}: site={x!r} oss={y!r}")

    def test_upside_all_keys_match_site(self):
        site = _site_rm()
        prices, dates = _series()
        a = site.compute_upside_risk(prices, dates)
        b = rm.compute_upside_risk(prices, dates)
        for k in site.UPSIDE_KEYS:
            x, y = a[k], b[k]
            ok = (x == y) or (isinstance(x, float) and isinstance(y, float)
                              and abs(x - y) < 1e-12)
            self.assertTrue(ok, f"{k}: site={x!r} oss={y!r}")

    def test_var_cvar_values(self):
        prices, dates = _series()
        r = rm.compute_downside_risk(prices, dates)
        self.assertGreater(r["historical_var_95"], 0)
        self.assertGreater(r["historical_var_99"], r["historical_var_95"])
        self.assertGreater(r["cvar_95"], r["historical_var_95"])   # ES >= VaR
        self.assertGreater(r["cvar_99"], r["historical_var_99"])

    def test_max_drawdown_period(self):
        prices, dates = _series()
        r = rm.compute_downside_risk(prices, dates)
        self.assertGreater(r["maximum_drawdown"], 0)
        self.assertIsNotNone(r["maximum_drawdown_peak_date"])
        self.assertLess(r["maximum_drawdown_peak_date"],
                        r["maximum_drawdown_trough_date"])
        self.assertGreaterEqual(r["maximum_drawdown_duration_days"], 0)

    def test_sharpe_rf_and_annualization(self):
        prices, dates = _series()
        r = rm.compute_downside_risk(prices, dates)
        # rf=3% 年化、252 交易日、年化波动=日波动×sqrt(252)（逐字口径）
        self.assertAlmostEqual(r["annualized_volatility"],
                               r["daily_volatility"] * math.sqrt(252), places=12)
        self.assertAlmostEqual(r["annualized_downside_deviation"],
                               r["daily_downside_deviation"] * math.sqrt(252), places=12)
        self.assertIsInstance(r["annualized_sharpe_ratio"], float)

    def test_insufficient_and_degenerate(self):
        """独立降级验证（不依赖网站，始终运行）。"""
        prices, dates = _series()
        for fn in ("compute_downside_risk", "compute_upside_risk"):
            # 单收益（2 价格）→ insufficient_returns
            b = getattr(rm, fn)(prices[:2], dates[:2])
            self.assertEqual(b["status"], "insufficient_data")
            self.assertEqual(b["reason"], "insufficient_returns")
            self.assertIsNone(b["maximum_drawdown"] if "maximum_drawdown" in b
                              else b["upward_quantile_95"])
            # 恒定价格 → zero_dispersion
            flat = [100.0] * 50
            fdates = [d.strftime("%Y-%m-%d") for d in pd.bdate_range("2022-01-03", periods=50)]
            z = getattr(rm, fn)(flat, fdates)
            self.assertEqual(z["reason"], "zero_dispersion")
            self.assertEqual(z["status"], "insufficient_data")

    def test_insufficient_parity_with_site(self):
        """开发者可选：降级 reason 与网站逐字对照。"""
        site = _site_rm()
        prices, dates = _series()
        for fn in ("compute_downside_risk", "compute_upside_risk"):
            a = getattr(site, fn)(prices[:2], dates[:2])
            b = getattr(rm, fn)(prices[:2], dates[:2])
            self.assertEqual(a["status"], b["status"])
            self.assertEqual(a["reason"], b["reason"])


class ContractTests(unittest.TestCase):
    """前端数据契约与编排降级。"""

    def _closes(self, start="2013-01-02", n=3200):
        """默认构造覆盖 10 年以上的序列（完备历史 → complete_10y）。

        _ten_year_floor 基于 as_of（数据末日）前推 10 年，故起点须早于该下限。
        """
        rng = np.random.default_rng(11)
        idx = pd.bdate_range(start, periods=n)
        return pd.DataFrame({
            "AAPL": 100 * np.cumprod(1 + rng.normal(0.0003, 0.011, n)),
            "0700.HK": 300 * np.cumprod(1 + rng.normal(0.0002, 0.009, n)),
        }, index=idx)

    def test_response_contract(self):
        closes = self._closes()
        vix = pd.DataFrame({"^VIX": 18 + np.abs(np.random.default_rng(3).normal(0, 1, len(closes)))},
                           index=closes.index)
        r = ra.analyze_risk(["AAPL", "0700.HK"], closes, vix_closes=vix,
                            now=pd.Timestamp("2026-03-31"))
        for k in ("status", "history_years", "min_observations", "required_vintage",
                  "excluded_crypto", "vix", "assets"):
            self.assertIn(k, r)
        self.assertEqual(r["status"], "ok")
        self.assertEqual(r["history_years"], 10)
        self.assertEqual(r["min_observations"], 750)
        self.assertEqual(len(r["assets"]), 2)
        row = r["assets"][0]
        for k in ("ticker", "members", "status", "reason", "sample_start", "as_of",
                  "observations", "sufficient_history", "sample_status", "metrics"):
            self.assertIn(k, row)
        self.assertEqual(row["sample_status"], "complete_10y")
        for k in rm.DOWNSIDE_KEYS:
            self.assertIn(k, row["metrics"])
        for k in rm.UPSIDE_KEYS:
            self.assertIn(k, r["vix"]["metrics"])

    def test_vix_uses_upside_keys_no_var(self):
        closes = self._closes()
        vix = pd.DataFrame({"^VIX": 18 + np.abs(np.random.default_rng(4).normal(0, 1, len(closes)))},
                           index=closes.index)
        r = ra.analyze_risk(["AAPL"], closes, vix_closes=vix)
        self.assertIn("upward_quantile_95", r["vix"]["metrics"])
        for forbidden in ("historical_var_95", "cvar_95", "maximum_drawdown"):
            self.assertNotIn(forbidden, r["vix"]["metrics"])

    def test_multicurrency_assets_and_crypto_excluded(self):
        closes = self._closes()
        vix = pd.DataFrame({"^VIX": 18 + np.abs(np.random.default_rng(5).normal(0, 1, len(closes)))},
                           index=closes.index)
        r = ra.analyze_risk(["AAPL", "0700.HK", "BTC-USD"], closes,
                            vix_closes=vix)
        self.assertEqual(r["excluded_crypto"], ["BTC-USD"])
        self.assertEqual([a["ticker"] for a in r["assets"]], ["AAPL", "0700.HK"])
        # 多币种币值不影响日收益指标（同一价格序列口径）
        self.assertEqual(r["assets"][0]["status"], "ok")
        self.assertEqual(r["assets"][1]["status"], "ok")

    def test_shorter_than_10y_degrades_sample_status(self):
        closes = self._closes(start="2022-01-03", n=900)
        vix = pd.DataFrame({"^VIX": 18 + np.abs(np.random.default_rng(6).normal(0, 1, len(closes)))},
                           index=closes.index)
        r = ra.analyze_risk(["AAPL"], closes, vix_closes=vix,
                            now=pd.Timestamp("2026-03-31"))
        self.assertEqual(r["assets"][0]["sample_status"], "shorter_than_10y")
        self.assertFalse(r["assets"][0]["sufficient_history"])
        self.assertEqual(r["assets"][0]["status"], "ok")   # 指标仍可算，仅历史不足标记

    def test_missing_column_degrades(self):
        closes = self._closes()
        r = ra.analyze_risk(["NOPE"], closes, vix_closes=pd.DataFrame())
        self.assertEqual(r["assets"][0]["status"], "unavailable")
        self.assertEqual(r["assets"][0]["reason"], "column_missing")
        self.assertIsNone(r["assets"][0]["metrics"])
        self.assertIn("unavailable", r["assets"][0]["sample_status"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
