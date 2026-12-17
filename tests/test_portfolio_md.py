"""test_portfolio_md.py — Markdown 表格输入解析测试（纯标准库，确定性）。

覆盖：正常表格 / 说明文字忽略 / BOM / 大小写与列序表头 / 分隔行 /
重复 ticker 合并 / ticker 规范化 / 非法 shares 与 ticker / 无表头无数据 /
转 CSV 文本。全部复用 portfolio_csv 的校验口径。
"""

import unittest

import risk_zoo.portfolio_md as md

VALID_MD = """# 我的持仓组合

这里是一段说明文字，会被忽略。

| ticker | shares |
| --- | --- |
| AAPL | 100 |
| MSFT | 50 |
| 0700.HK | 200 |

> 备注也会被忽略。
"""


class MdParseTests(unittest.TestCase):
    def test_valid_table_ignores_prose(self):
        self.assertEqual(md.parse_portfolio_md(VALID_MD), [
            {"ticker": "AAPL", "shares": 100.0},
            {"ticker": "MSFT", "shares": 50.0},
            {"ticker": "0700.HK", "shares": 200.0},
        ])

    def test_bom_and_header_case_and_column_order(self):
        text = "\ufeff| shares | TICKER |\n|:---:|:---:|\n| 25 | aapl |\n"
        self.assertEqual(md.parse_portfolio_md(text), [
            {"ticker": "AAPL", "shares": 25.0},
        ])

    def test_duplicate_ticker_merges_in_order(self):
        text = ("| ticker | shares |\n| --- | --- |\n"
                "| AAPL | 100 |\n| MSFT | 50 |\n| 700.HK | 25 |\n| AAPL | 25 |\n")
        self.assertEqual(md.parse_portfolio_md(text), [
            {"ticker": "AAPL", "shares": 125.0},
            {"ticker": "MSFT", "shares": 50.0},
            {"ticker": "0700.HK", "shares": 25.0},
        ])

    def test_invalid_shares(self):
        for bad in ("-5", "0", "abc", "nan", "inf"):
            with self.subTest(bad=bad), self.assertRaises(md.MdInputError):
                md.parse_portfolio_md(f"| ticker | shares |\n| --- | --- |\n| AAPL | {bad} |\n")

    def test_invalid_ticker(self):
        for bad in ("", "bad ticker", "AAPL?"):
            with self.subTest(bad=bad), self.assertRaises(md.MdInputError):
                md.parse_portfolio_md(
                    f"| ticker | shares |\n| --- | --- |\n| {bad} | 100 |\n")

    def test_wrong_column_count(self):
        with self.assertRaises(md.MdInputError):
            md.parse_portfolio_md(
                "| ticker | shares |\n| --- | --- |\n| AAPL | 100 | extra |\n")

    def test_no_header_or_empty(self):
        for bad in ("", "   ", "just prose, no table", "| a | b |\n| --- | --- |\n| x | 1 |\n"):
            with self.subTest(bad=bad), self.assertRaises(md.MdInputError):
                md.parse_portfolio_md(bad)

    def test_to_csv_text(self):
        csv = md.md_to_csv_text(VALID_MD)
        self.assertEqual(csv, "ticker,shares\nAAPL,100.0\nMSFT,50.0\n0700.HK,200.0\n")


if __name__ == "__main__":
    unittest.main(verbosity=2)
