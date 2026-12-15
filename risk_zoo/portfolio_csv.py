"""portfolio_csv.py — 开源版 CSV 输入解析与校验（纯标准库，零三方依赖）。

输入契约：portfolio.csv 恰好两列 ``ticker,shares``；ticker 非空且格式合法；
shares 必须为有限正数。重复 ticker 采用明确且一致的规则：**shares 累加合并，
保持首次出现顺序**（不静默丢弃任一行的份额）。

ticker 规范化沿用网站 ticker_canon.normalize_symbol 的逐字规则（零依赖副本），
保证 700.HK → 0700.HK、BRK.B → BRK-B 等与网站游客端口径一致。
"""

import csv
import io
import math
import re

REQUIRED_COLUMNS = ("ticker", "shares")
_RE_TICKER = re.compile(r"^[A-Z0-9][A-Z0-9.\-]{0,19}$")


class CsvInputError(ValueError):
    """CSV 契约错误；消息包含行号与可理解的中文说明。"""


def normalize_symbol(sym):
    """ticker 规范化（逐字迁移自网站 ticker_canon.normalize_symbol，零三方依赖）。"""
    s = sym.strip().upper()
    if s == "BTC":
        return "BTC-USD"
    if s == "ETH":
        return "ETH-USD"
    if "BRK" in s or ".B" in s:
        return s.replace(".", "-")
    if s.endswith(".HK"):
        code = s.split(".")[0]
        if code.isdigit():
            if 1 <= len(code) <= 4:
                return code.zfill(4) + ".HK"
            return code + ".HK"
        return s
    if s.isdigit():
        if len(s) <= 4:
            return s.zfill(4) + ".HK"
        if len(s) == 5:
            return s + ".HK"
        if len(s) == 6:
            if s[0] in ("0", "3"):
                return s + ".SZ"
            if s[0] in ("6",):
                return s + ".SS"
        return s
    return s


def _valid_ticker(sym):
    return bool(_RE_TICKER.match(sym))


def _parse_shares(raw, lineno):
    if not raw:
        raise CsvInputError(f"第 {lineno} 行 shares 为空")
    try:
        value = float(raw)
    except (TypeError, ValueError):
        raise CsvInputError(f"第 {lineno} 行 shares 不是有效数字: {raw!r}")
    if not math.isfinite(value):
        raise CsvInputError(f"第 {lineno} 行 shares 必须为有限数: {raw!r}")
    if value <= 0:
        raise CsvInputError(f"第 {lineno} 行 shares 必须为正数: {raw!r}")
    return value


def parse_portfolio_csv(text):
    """解析 CSV 文本 → ``[{"ticker": str, "shares": float}, ...]``。

    重复 ticker：shares 累加合并，按首次出现顺序输出。
    """
    if not isinstance(text, str) or not text.strip():
        raise CsvInputError("CSV 内容为空")
    reader = csv.DictReader(io.StringIO(text))
    if reader.fieldnames is None:
        raise CsvInputError("CSV 缺少表头，应为: ticker,shares")
    header = [h.strip().lstrip("\ufeff").lower() for h in reader.fieldnames]
    if len(header) != 2 or len(set(header)) != 2 or set(header) != set(REQUIRED_COLUMNS):
        raise CsvInputError(
            f"CSV 只能包含 ticker 与 shares 两列（当前: {reader.fieldnames!r}）")
    reader.fieldnames = header

    merged = {}
    for lineno, row in enumerate(reader, start=2):
        if None in row and row[None]:
            raise CsvInputError(f"第 {lineno} 行含超出两列的额外字段")
        raw_ticker = (row.get("ticker") or "").strip()
        if not raw_ticker:
            raise CsvInputError(f"第 {lineno} 行 ticker 为空")
        ticker = normalize_symbol(raw_ticker)
        if not _valid_ticker(ticker):
            raise CsvInputError(f"第 {lineno} 行 ticker 非法: {raw_ticker!r}")
        shares = _parse_shares((row.get("shares") or "").strip(), lineno)
        total = merged.get(ticker, 0.0) + shares
        if not math.isfinite(total):
            raise CsvInputError(f"第 {lineno} 行 shares 累加后溢出，请检查数值量级")
        merged[ticker] = total

    if not merged:
        raise CsvInputError("CSV 无有效持仓行")
    return [{"ticker": t, "shares": s} for t, s in merged.items()]
