"""test_p2b1.py — P2-B1 Portfolio Analysis 最小定向测试（unittest，注入式无网络）。

覆盖：市值与权重守恒 / 多币种换算 / 历史收益与波动率 / YTD 基准日期与口径 /
样本不足降级 / 字段契约一致性 / 与网站数学同输入的数值对比。
"""

import math
import unittest
from datetime import date, datetime

import pandas as pd

import risk_zoo.valuation_analysis as va
import risk_zoo.valuation_ytd as vy
import risk_zoo.valuation_distribution as vd
import risk_zoo.portfolio_analysis as pa

CSV = "ticker,shares\nAAPL,100\nMSFT,50\n0700.HK,200\n"


def _closes():
    """两年+上年末基准的确定性收盘价矩阵（含 2025-12-31 基准）。"""
    idx = pd.bdate_range("2025-12-30", "2026-03-10")
    n = len(idx)
    data = {
        "AAPL": [100.0 + i * 0.5 for i in range(n)],
        "MSFT": [200.0 + i * 1.0 for i in range(n)],
        "0700.HK": [300.0 + i * 0.2 for i in range(n)],
    }
    return pd.DataFrame(data, index=idx)


class RowTests(unittest.TestCase):
    def test_mv_and_weight_conservation(self):
        closes = _closes()
        currencies = {
            "AAPL": {"ticker": "AAPL", "currency": "USD", "unit_scale": 1.0,
                     "quote_unit": "USD", "source": "metadata", "supported": True, "reason": ""},
            "MSFT": {"ticker": "MSFT", "currency": "USD", "unit_scale": 1.0,
                     "quote_unit": "USD", "source": "metadata", "supported": True, "reason": ""},
            "0700.HK": {"ticker": "0700.HK", "currency": "HKD", "unit_scale": 1.0,
                        "quote_unit": "HKD", "source": "metadata", "supported": True, "reason": ""},
        }
        fx = {"usd_hkd": 7.8, "usd_cny": 7.2, "as_of": "live", "source": "live",
              "degraded": False, "age_days": 0.0}
        rows, total = va.compute_rows(
            [{"ticker": "AAPL", "shares": 100.0},
             {"ticker": "MSFT", "shares": 50.0},
             {"ticker": "0700.HK", "shares": 200.0}], closes, currencies, fx)

        last_aapl = float(closes["AAPL"].dropna().iloc[-1])
        last_msft = float(closes["MSFT"].dropna().iloc[-1])
        last_hkd = float(closes["0700.HK"].dropna().iloc[-1])
        self.assertAlmostEqual(rows[0]["market_value_usd"], round(100 * last_aapl, 2))
        self.assertAlmostEqual(rows[1]["market_value_usd"], round(50 * last_msft, 2))
        self.assertAlmostEqual(rows[2]["market_value_usd"], round(200 * last_hkd / 7.8, 2))
        self.assertAlmostEqual(total, round(sum(r["market_value_usd"] for r in rows), 2))
        # 权重百分数守恒 ≈100（两位 round 累积误差 ≤0.05）
        self.assertAlmostEqual(sum(r["weight"] for r in rows), 100.0, delta=0.1)
        self.assertLessEqual(max(r["weight"] for r in rows), 100.0)

    def test_multicurrency_and_minor_unit_rejected(self):
        closes = pd.DataFrame({"BP.L": [345.5] * 5},
                              index=pd.bdate_range("2026-01-02", periods=5))
        currencies = {"BP.L": {"ticker": "BP.L", "currency": "GBP", "unit_scale": 0.01,
                               "quote_unit": "GBp", "source": "metadata",
                               "supported": False, "reason": "unsupported_currency"}}
        rows, total = va.compute_rows([{"ticker": "BP.L", "shares": 100.0}],
                                      closes, currencies, {"usd_hkd": 7.8, "usd_cny": 7.2})
        self.assertEqual(rows[0]["valuation_status"], "unvalued")
        self.assertEqual(rows[0]["drop_reason"], "unsupported_currency")
        self.assertIsNone(rows[0]["market_value_usd"])
        self.assertEqual(total, 0.0)

    def test_historical_return_volatility(self):
        # 权威门禁要求 hist_len>=120；给 122 个月末价 → pct_change 后 121 月。
        idx = pd.date_range("2016-01-31", "2026-02-28", freq="ME")
        closes = pd.DataFrame({"AAPL": [100 * (1.01 ** i) for i in range(len(idx))]},
                              index=idx)
        out = va.compute_outlook(closes, ["AAPL"], {"AAPL": 10000.0})
        self.assertEqual(out["status"], "ok")
        self.assertGreater(out["expected_annual_return"], 0.0)   # 单调上涨 → 正收益
        self.assertGreater(out["model_volatility"], 0.0)
        self.assertAlmostEqual(out["model_variance"], out["model_volatility"] ** 2)
        self.assertEqual(out["common_months"], 120)   # tail(120) 合同

    def test_outlook_no_eligible_holdings(self):
        # 单标的 hist_len<120 → gated 为空 → no_eligible_holdings（权威 :266-268）。
        idx = pd.date_range("2025-01-31", "2025-06-30", freq="ME")
        closes = pd.DataFrame({"AAPL": [100.0] * len(idx)}, index=idx)
        out = va.compute_outlook(closes, ["AAPL"], {"AAPL": 10000.0})
        self.assertEqual(out["status"], "no_eligible_holdings")
        self.assertIsNone(out["expected_annual_return"])
        self.assertIsNone(out["model_volatility"])

    def test_outlook_insufficient_common_history(self):
        # 两标的各自 hist_len>=120，但共同完整月<120 → listwise dropna 后降级。
        # AAPL 在早期 121 月有数据、MSFT 在晚期 121 月有数据，各自过门禁但重叠不足。
        idx = pd.date_range("2010-01-31", "2026-02-28", freq="ME")
        n = len(idx)  # ~193 月
        aapl = [100.0 * (1.01 ** i) for i in range(n)]
        msft = [200.0 * (1.005 ** i) for i in range(n)]
        closes = pd.DataFrame({"AAPL": aapl, "MSFT": msft}, index=idx)
        closes.iloc[122:, closes.columns.get_loc("AAPL")] = None   # AAPL 只覆盖前 122 行
        closes.iloc[:n - 122, closes.columns.get_loc("MSFT")] = None  # MSFT 只覆盖后 122 行
        out = va.compute_outlook(closes, ["AAPL", "MSFT"],
                                 {"AAPL": 10000.0, "MSFT": 10000.0})
        self.assertEqual(out["status"], "insufficient_common_history")
        self.assertIsNone(out["expected_annual_return"])
        self.assertIsNone(out["model_volatility"])


class YtdTests(unittest.TestCase):
    def test_ytd_baseline_and_formula(self):
        """基准取上年最后有效交易日；YTD = 期末/基准-1；波动仅本年度日收益。"""
        idx = pd.to_datetime(["2025-12-30", "2025-12-31", "2026-01-02",
                              "2026-01-05", "2026-01-06"])
        closes = pd.DataFrame({"AAPL": [100.0, 110.0, 120.0, 130.0, 140.0]}, index=idx)
        shares = {"AAPL": 10.0}
        fx = {"AAPL": 1.0}
        us = {"AAPL": 1.0}
        res = vy.compute_ytd_direct(["AAPL"], shares, closes, fx, us,
                                    now=datetime(2026, 1, 6))
        self.assertEqual(res["status"], "complete")
        # 基准 = 上年末 2025-12-31 的 110；期末 = 140 → 140/110 - 1
        self.assertAlmostEqual(res["ytd_return"], 140.0 / 110.0 - 1.0)
        self.assertEqual(res["start_date"], "2025-12-31")
        self.assertEqual(res["end_date"], "2026-01-06")
        self.assertGreater(res["ytd_annualized_volatility"], 0.0)
        self.assertEqual(res["currency_basis"], "USD")

    def test_insufficient_samples_never_fabricate(self):
        idx = pd.to_datetime(["2025-12-31", "2026-01-02"])
        closes = pd.DataFrame({"AAPL": [100.0, 110.0]}, index=idx)
        res = vy.compute_ytd_direct(
            ["AAPL"], {"AAPL": 10.0}, closes, {"AAPL": 1.0}, {"AAPL": 1.0},
            now=datetime(2026, 1, 2))
        self.assertEqual(res["status"], "insufficient_data")
        self.assertIsNone(res["ytd_return"])
        self.assertIsNone(res["ytd_annualized_volatility"])

    def test_year_start_late_listing_excluded(self):
        idx = pd.to_datetime(["2025-12-31", "2026-06-01", "2026-06-02", "2026-06-03"])
        closes = pd.DataFrame({"AAPL": [100.0, 110.0, 120.0, 130.0]}, index=idx)
        res = vy.compute_ytd_direct(
            ["AAPL"], {"AAPL": 10.0}, closes, {"AAPL": 1.0}, {"AAPL": 1.0},
            now=datetime(2026, 6, 3))
        self.assertIn("AAPL", res["excluded_symbols"])


class DistributionContractTests(unittest.TestCase):
    def test_missing_providers_explicitly_unavailable(self):
        rows = [{"ticker": "AAPL", "dropped": False, "market_value_usd": 100.0,
                 "weight": 100.0, "exchange": None, "sector_breakdown": None}]
        d = vd.build_distributions(rows, 100.0)
        self.assertEqual(d["holdings"]["data_status"], "ok")
        self.assertEqual(d["listing_market"]["data_status"], "unavailable")
        self.assertEqual(d["sector_exposure"]["data_status"], "unavailable")
        self.assertEqual(d["fund_top_holdings"]["data_status"], "unavailable")

    def test_frontend_contract_fields(self):
        data = portfolio_analysis_stub()
        self.assertIn("input", data)
        self.assertIn("representative_projection", data)
        self.assertIn("fund_top_holdings", data)
        inp = data["input"]
        for key in ("holdings", "total_value_usd", "valuation_status",
                    "valuation_completeness", "valued_count", "total_count"):
            self.assertIn(key, inp)
        row = inp["holdings"][0]
        for key in ("ticker", "shares", "market_value_usd", "weight",
                    "valuation_status", "dropped"):
            self.assertIn(key, row)
        # 权重为百分数（0..100），不是小数
        self.assertLessEqual(row["weight"], 100.0)
        self.assertEqual(data["total_value_usd"], inp["total_value_usd"])


def portfolio_analysis_stub():
    """用注入函数走完整 analyze，验证端到端契约（确定性、无网络）。"""
    closes = _closes()

    def yf(tickers, start, end):
        return closes[[t for t in tickers if t in closes.columns]].copy()

    def meta(t):
        return {"currency": {"AAPL": "USD", "MSFT": "USD", "0700.HK": "HKD"}[t]}

    def fx(t):
        return {"regularMarketPrice": 7.8 if t == "USDHKD=X" else 7.2}

    return pa.analyze(CSV, now=datetime(2026, 3, 10), yf_download=yf,
                      meta_fetcher=meta, fx_fetcher=fx)


class IntegrationTests(unittest.TestCase):
    def test_end_to_end_structure(self):
        data = portfolio_analysis_stub()
        self.assertEqual(len(data["input"]["holdings"]), 3)
        self.assertEqual(data["input"]["valued_count"], 3)
        self.assertEqual(data["input"]["valuation_status"], "ok")
        self.assertAlmostEqual(sum(r["weight"] for r in data["input"]["holdings"]),
                               100.0, delta=0.1)
        self.assertEqual(data["meta"]["failed_tickers"], [])
        self.assertIn("history_outlook", data)
        self.assertIn("ytd", data)
        self.assertIn("distributions", data)


if __name__ == "__main__":
    unittest.main(verbosity=2)
