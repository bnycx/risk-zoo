"""test_p3a.py — P3-A 统一输出集成测试（最小必要，注入式确定性）。

覆盖：results.json 可解析 / 三模块完整 / 守恒 / 当前组合关联 /
失败状态保留 / 无示例残留 / 与各阶段数值一致 / 持仓行情只下载一次。
"""

import json
import math
import os
import tempfile
import unittest

import numpy as np
import pandas as pd

import run_analysis as run
from risk_zoo.market_prices import download_closes

CSV = "ticker,shares\nAAPL,100\nMSFT,50\n0700.HK,200\n"
IDX = pd.date_range("2014-01-02", "2026-03-31", freq="B")
TICKERS = ["AAPL", "MSFT", "0700.HK"]


def _injected_download():
    """构造确定性 yfinance.download 注入函数：持仓/VIX/因子 ETF 各返回合理序列。"""
    rng = np.random.default_rng(2026)
    factor_etfs = ["VTI", "BIL", "MCHI", "IWD", "IWF", "MTUM",
                   "TLT", "HYG", "IEI", "DBC", "GLD", "EWH"]

    def download(tickers, start, end, **kw):
        ts = [tickers] if isinstance(tickers, str) else list(tickers)
        # 对齐真实 download_closes 返回的 MultiIndex 形态：[('Close', ticker), ...]
        cols = pd.MultiIndex.from_product([["Close"], ts], names=["Price", "Ticker"])
        data = {}
        for t in ts:
            # BIL 是因子空腿：给极低漂移，使 long-short 价差为正、因子 MV max_sharpe 可行
            if t == "^VIX":
                drift, vol, base = 0.0006, 0.012, 18.0
            elif t == "BIL":
                drift, vol, base = 0.00005, 0.001, 100.0
            else:
                drift, vol, base = 0.0015, 0.010, (300.0 if t.endswith(".HK") else 100.0)
            data[("Close", t)] = base * np.cumprod(1 + rng.normal(drift, vol, len(IDX)))
        return pd.DataFrame(data, index=IDX, columns=cols)

    return download


def _injected_meta(t):
    return {"currency": {"AAPL": "USD", "MSFT": "USD", "0700.HK": "HKD"}[t]}


def _injected_fx(t):
    return {"regularMarketPrice": 7.8 if t == "USDHKD=X" else 7.2}


class IntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fd, cls.tmp = tempfile.mkstemp(suffix=".csv", prefix="p3a_")
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(CSV)
        cls.results = run.build_results(
            cls.tmp, yf_download=_injected_download(),
            meta_fetcher=_injected_meta, fx_fetcher=_injected_fx)
        cls.raw = json.dumps(cls.results, ensure_ascii=False, allow_nan=False)

    @classmethod
    def tearDownClass(cls):
        if os.path.exists(cls.tmp):
            os.remove(cls.tmp)

    def test_01_json_serializable_and_parseable(self):
        parsed = json.loads(self.raw)
        self.assertEqual(parsed["schema_version"], "risk-zoo-oss-v1")
        for key in ("valuation", "risk", "optimize",
                    "current_portfolio_analysis", "source"):
            self.assertIn(key, parsed)

    def test_02_three_modules_complete(self):
        v, r, o = self.results["valuation"], self.results["risk"], self.results["optimize"]
        self.assertEqual(v["valuation_status"], "ok")
        self.assertEqual(v["input"]["valued_count"], 3)
        self.assertEqual(len(r["assets"]), 3)
        self.assertEqual(r["vix"]["status"], "ok")
        self.assertTrue(o["ok"])
        for k in ("max_sharpe", "min_variance", "factor_mv_max_sharpe",
                  "factor_mv_min_vol", "nco", "rp", "hrp"):
            self.assertEqual(o["statuses"][k], "success", f"{k}: {o['statuses'][k]}")

    def test_03_weights_and_risk_contrib_conservation(self):
        o = self.results["optimize"]
        for k in ("max_sharpe", "min_variance", "factor_mv_max_sharpe",
                  "factor_mv_min_vol", "nco", "rp", "hrp"):
            w = o[k]["weights"]
            rc = o[k]["risk_contrib"]
            self.assertTrue(w and rc)
            self.assertAlmostEqual(sum(w.values()), 100.0, delta=0.1)
            self.assertAlmostEqual(sum(rc.values()), 100.0, delta=0.1)
        self.assertAlmostEqual(
            sum(x["weight"] for x in self.results["valuation"]["input"]["holdings"]),
            100.0, delta=0.1)

    def test_04_current_portfolio_linked(self):
        cpa = self.results["current_portfolio_analysis"]
        ol = self.results["valuation"]["history_outlook"]
        for k in ("status", "expected_annual_return", "model_variance",
                  "model_volatility", "portfolio_coverage", "common_months"):
            self.assertEqual(cpa[k], ol.get(k))
        self.assertEqual(cpa["status"], "ok")
        self.assertIsInstance(cpa["expected_annual_return"], float)

    def test_05_failure_states_preserved(self):
        # 注入缺列场景：某持仓无行情，valuation 应 partial、risk 行 unavailable，不伪造 0。
        def partial_download(tickers, start, end, **kw):
            ts = [tickers] if isinstance(tickers, str) else list(tickers)
            present = [t for t in ts if t != "MSFT"]
            cols = pd.MultiIndex.from_product([["Close"], present], names=["Price", "Ticker"])
            rng = np.random.default_rng(1)
            data = {("Close", t): 100 * np.cumprod(1 + rng.normal(0.0004, 0.011, len(IDX)))
                    for t in present}
            return pd.DataFrame(data, index=IDX, columns=cols)

        res = run.build_results(
            self.tmp, yf_download=partial_download,
            meta_fetcher=_injected_meta, fx_fetcher=_injected_fx)
        v = res["valuation"]
        self.assertEqual(v["valuation_status"], "partial")
        dropped = [h for h in v["input"]["holdings"] if h["dropped"]]
        self.assertTrue(any(h["ticker"] == "MSFT" for h in dropped))
        msft = next(h for h in v["input"]["holdings"] if h["ticker"] == "MSFT")
        self.assertIsNone(msft["market_value_usd"])   # 不伪造 0

    def test_06_no_example_residue(self):
        for bad in ("EXAMPLE_", "guest_quota", "is_example\": true", "example-valuation"):
            self.assertNotIn(bad, self.raw, f"示例残留: {bad}")
        self.assertFalse(self.results["source"]["is_example"])

    def test_07_values_consistent_with_stages(self):
        # 单位：权重百分数、收益/波动百分数、Sharpe 比率；rf=3%/252 与口径信息一致。
        calc = self.results["source"]["calculation"]
        self.assertEqual(calc["weight_unit"], "percent")
        self.assertEqual(calc["risk_free_rate_annual"], 0.03)
        self.assertEqual(calc["trading_days_per_year"], 252)
        w = self.results["optimize"]["max_sharpe"]["weights"]
        self.assertLessEqual(max(w.values()), 80.0 + 0.1)  # max_weight=0.8
        # 风险指标与 P2-B2 口径：VaR99 > VaR95、CVaR >= VaR
        m = self.results["risk"]["assets"][0]["metrics"]
        self.assertGreater(m["historical_var_99"], m["historical_var_95"])
        self.assertGreaterEqual(m["cvar_95"], m["historical_var_95"])

    def test_08_holdings_downloaded_once(self):
        import yfinance as yf
        orig = yf.download
        calls = []
        def counted(tickers, *a, **kw):
            calls.append([tickers] if isinstance(tickers, str) else list(tickers))
            return _injected_download()(tickers, *a, **kw)
        yf.download = counted
        try:
            run.build_results(self.tmp, meta_fetcher=_injected_meta,
                              fx_fetcher=_injected_fx)   # 仅 yf.download 走注入计数
        finally:
            yf.download = orig
        hold_calls = [c for c in calls if set(c) & set(TICKERS)]
        self.assertEqual(len(hold_calls), 1)
        self.assertEqual(set(hold_calls[0]), set(TICKERS))


if __name__ == "__main__":
    unittest.main(verbosity=2)
