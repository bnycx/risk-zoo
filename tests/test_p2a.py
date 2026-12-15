"""test_p2a.py — P2-A 最小必要测试（unittest，纯标准库 + pandas）。

覆盖：正常 CSV / 无效 shares / 重复 ticker / 无效 ticker / 下载失败 /
历史不足 / FX 与报价单位。全部使用注入函数，确定性、无网络。
"""

import unittest
from datetime import date

import pandas as pd

import risk_zoo.portfolio_csv as portfolio_csv
import risk_zoo.market_prices as market_prices
import risk_zoo.market_currency as market_currency
import risk_zoo.market_input as market_input

VALID_CSV = "ticker,shares\nAAPL,100\nMSFT,50\n0700.HK,200\n"


class CsvTests(unittest.TestCase):
    def test_valid(self):
        rows = portfolio_csv.parse_portfolio_csv(VALID_CSV)
        self.assertEqual(rows, [
            {"ticker": "AAPL", "shares": 100.0},
            {"ticker": "MSFT", "shares": 50.0},
            {"ticker": "0700.HK", "shares": 200.0},
        ])

    def test_invalid_shares(self):
        for bad in ("-5", "0", "abc", "nan", "inf"):
            with self.subTest(bad=bad), self.assertRaises(portfolio_csv.CsvInputError):
                portfolio_csv.parse_portfolio_csv(f"ticker,shares\nAAPL,{bad}\n")

    def test_duplicate_ticker_merges_shares_in_order(self):
        rows = portfolio_csv.parse_portfolio_csv(
            "ticker,shares\nAAPL,100\nMSFT,50\nAAPL,25\n")
        self.assertEqual(rows, [
            {"ticker": "AAPL", "shares": 125.0},
            {"ticker": "MSFT", "shares": 50.0},
        ])

    def test_invalid_ticker(self):
        for bad in ("", "  ", "AAPL,100,X"):
            with self.subTest(bad=bad), self.assertRaises(portfolio_csv.CsvInputError):
                portfolio_csv.parse_portfolio_csv(f"ticker,shares\n{bad},100\n")
        with self.assertRaises(portfolio_csv.CsvInputError):
            portfolio_csv.parse_portfolio_csv("ticker,shares\nAAPL,10,extra\n")

    def test_extra_column(self):
        with self.assertRaises(portfolio_csv.CsvInputError):
            portfolio_csv.parse_portfolio_csv("ticker,shares,foo\nAAPL,100,x\n")


class PriceTests(unittest.TestCase):
    def test_window_defaults_to_10y_and_complete_month(self):
        start, end, rv = market_prices.target_window(now=date(2026, 12, 15), years=10)
        self.assertEqual(rv, "2026-11")
        self.assertEqual(end.isoformat(), "2026-12-01")
        self.assertTrue(start < end)

    def test_adjusted_close_from_multiindex(self):
        idx = pd.bdate_range("2026-01-02", periods=3)
        df = pd.DataFrame({("Close", "AAPL"): [1.0, 2.0, 3.0],
                           ("Open", "AAPL"): [9.0, 9.0, 9.0]}, index=idx)
        df.columns = pd.MultiIndex.from_tuples(df.columns)
        got = market_prices.download_closes(
            ["AAPL"], date(2026, 1, 1), date(2026, 2, 1),
            yf_download=lambda t, s, e: df)
        self.assertEqual(list(got.columns), ["AAPL"])
        self.assertEqual(list(got["AAPL"]), [1.0, 2.0, 3.0])

    def test_columns_follow_input_order(self):
        idx = pd.bdate_range("2026-01-02", periods=2)
        df = pd.DataFrame({("Close", "MSFT"): [1.0, 2.0],
                           ("Close", "AAPL"): [3.0, 4.0]}, index=idx)
        df.columns = pd.MultiIndex.from_tuples(df.columns)
        got = market_prices.download_closes(
            ["AAPL", "MSFT"], date(2026, 1, 1), date(2026, 2, 1),
            yf_download=lambda t, s, e: df)
        self.assertEqual(list(got.columns), ["AAPL", "MSFT"])

    def test_download_failure_returns_none(self):
        got = market_prices.download_closes(
            ["NOPE"], date(2026, 1, 1), date(2026, 2, 1),
            yf_download=lambda t, s, e: None)
        self.assertIsNone(got)

    def test_insufficient_history_not_faked(self):
        idx = pd.bdate_range("2026-01-02", periods=2)
        df = pd.DataFrame({"AAPL": [1.0, 2.0]}, index=idx)
        got = market_prices.download_closes(
            ["AAPL"], date(2026, 1, 1), date(2026, 2, 1),
            yf_download=lambda t, s, e: df)
        self.assertEqual(len(got), 2)  # 保留真实条数，不补零、不外推


class CurrencyFxTests(unittest.TestCase):
    def test_gbp_minor_unit(self):
        spec = market_currency.resolve_currency("BP.L", fetcher=lambda t: {"currency": "GBp"})
        self.assertEqual(spec.currency, "GBP")
        self.assertEqual(spec.quote_unit, "GBp")
        self.assertAlmostEqual(spec.unit_scale, 0.01)
        # 网站口径：GBP 不在 SUPPORTED_CURRENCIES(USD/HKD/CNY)，
        # 正确识别单位乘数但显式拒绝估值（不静默按 1.0 换算）。
        self.assertFalse(spec.supported)
        with self.assertRaises(market_currency.UnsupportedCurrency):
            spec.settlement_price(345.5)

    def test_ila_minor_unit(self):
        spec = market_currency.resolve_currency("TEVA.TA", fetcher=lambda t: {"currency": "ILA"})
        self.assertEqual(spec.currency, "ILS")
        self.assertAlmostEqual(spec.unit_scale, 0.01)

    def test_suffix_fallback_hk(self):
        spec = market_currency.resolve_currency("0700.HK", fetcher=lambda t: None)
        self.assertEqual(spec.currency, "HKD")
        self.assertEqual(spec.source, "suffix")

    def test_unresolved_currency_explicit_fail(self):
        spec = market_currency.resolve_currency("XYZ.ZZ", fetcher=lambda t: None)
        self.assertFalse(spec.supported)
        self.assertEqual(spec.reason, "currency_unresolved")
        with self.assertRaises(market_currency.UnsupportedCurrency):
            spec.settlement_price(1.0)

    def test_fx_usd_bridge_and_banned_pairs(self):
        snap = market_currency.FxSnapshot(7.8, 7.2, "live", "live")
        self.assertAlmostEqual(market_currency.rate("USD", "HKD", snap), 7.8)
        self.assertAlmostEqual(market_currency.rate("CNY", "HKD", snap), 7.8 / 7.2)
        self.assertAlmostEqual(market_currency.rate("HKD", "HKD", snap), 1.0)
        for pair in market_currency.BANNED_PAIRS:
            self.assertNotIn(pair, market_currency.PRIMARY_PAIRS)

    def test_fx_unavailable_never_fabricates(self):
        with self.assertRaises(market_currency.FxUnavailable):
            market_currency.get_snapshot(fetcher=lambda t: None)
        with self.assertRaises(market_currency.FxUnavailable):
            market_currency.get_snapshot(
                fetcher=lambda t: {"regularMarketPrice": 99.0} if t == "USDHKD=X" else None)


class IntegrationTests(unittest.TestCase):
    def test_build_market_data_with_injected_sources(self):
        idx = pd.bdate_range("2026-10-02", periods=5)
        df = pd.DataFrame({("Close", t): [100.0 + i for i in range(5)]
                           for t in ["AAPL", "MSFT", "0700.HK"]}, index=idx)
        df.columns = pd.MultiIndex.from_tuples(df.columns)

        def meta(t):
            return {"currency": {"AAPL": "USD", "MSFT": "USD", "0700.HK": "HKD"}[t]}

        def fx(t):
            return {"regularMarketPrice": 7.8 if t == "USDHKD=X" else 7.2}

        data = market_input.build_market_data(
            VALID_CSV, now=date(2026, 12, 15),
            yf_download=lambda t, s, e: df, meta_fetcher=meta, fx_fetcher=fx)
        self.assertEqual(data["meta"]["failed_tickers"], [])
        self.assertEqual(data["currencies"]["0700.HK"]["currency"], "HKD")
        self.assertEqual(data["fx"]["usd_hkd"], 7.8)
        usd = market_input.to_usd_value("0700.HK", 300.0, data)
        self.assertAlmostEqual(usd, 300.0 / 7.8)

    def test_failed_ticker_recorded_not_faked(self):
        idx = pd.bdate_range("2026-10-02", periods=5)
        df = pd.DataFrame({"AAPL": [100.0] * 5}, index=idx)
        meta = lambda t: {"currency": "USD" if t == "AAPL" else "HKD"}
        fx = lambda t: {"regularMarketPrice": 7.8 if t == "USDHKD=X" else 7.2}
        data = market_input.build_market_data(
            VALID_CSV, now=date(2026, 12, 15),
            yf_download=lambda t, s, e: df, meta_fetcher=meta, fx_fetcher=fx)
        self.assertEqual(data["meta"]["failed_tickers"], ["MSFT", "0700.HK"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
