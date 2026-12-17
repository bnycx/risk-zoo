"""portfolio_md.py — 开源版 Markdown 表格输入解析（纯标准库，零三方依赖）。

用户直接编辑 ``portfolio.md`` 中的 Markdown 表格来输入持仓；本模块把表格解析为
与 CSV 通道完全一致的 ``[{"ticker": str, "shares": float}, ...]``，并复用
portfolio_csv 的 ticker 规范化与 shares 校验规则，保证两条输入通道口径一致。

识别契约：
  - 表头行必须同时含 ticker 与 shares 两列（忽略大小写与首尾空格）；
  - 表头后紧跟的 Markdown 分隔行（如 | --- | --- |）被跳过；
  - 表格以外的标题、说明、空行一律忽略，便于在 MD 中加注释；
  - 数据行恰好两列，重复 ticker 的 shares 累加合并、保持首次出现顺序。

解析后的结果经 md_to_csv_text 规范化为标准 CSV 文本，交给下游既有计算模块，
因此三条分析的计算链路不感知输入格式。
"""

import math
import re

from risk_zoo.portfolio_csv import (
    CsvInputError as MdInputError,
    REQUIRED_COLUMNS,
    _parse_shares,
    _valid_ticker,
    normalize_symbol,
)

# Markdown 表格分隔行：| --- | :---: | 等；只含 : - | 与空白，且至少有一个 3+ 横线段
_RE_SEPARATOR = re.compile(r"^[\s|:-]*-{3,}[\s|:-]*$")


def _split_row(line):
    """解析一行 Markdown 表格为单元格列表；非表格行返回 None。"""
    stripped = line.strip().lstrip("\ufeff")
    if "|" not in stripped:
        return None
    cells = stripped.strip("|").split("|")
    return [c.strip() for c in cells]


def _is_separator(cells):
    return bool(cells) and all(_RE_SEPARATOR.match(c) if c else True for c in cells) \
        and any("-" in c for c in cells)


def _parse_header(cells):
    """返回 (ticker列号, shares列号)；不是有效表头则返回 None。"""
    lowered = [c.lower() for c in cells]
    if len(lowered) != 2 or len(set(lowered)) != 2:
        return None
    if set(lowered) != set(REQUIRED_COLUMNS):
        return None
    return lowered.index("ticker"), lowered.index("shares")


def parse_portfolio_md(text):
    """解析 Markdown 表格文本 → ``[{"ticker": str, "shares": float}, ...]``。

    重复 ticker：shares 累加合并，按首次出现顺序输出。表格外的文字被忽略。
    """
    if not isinstance(text, str) or not text.strip():
        raise MdInputError("Markdown 内容为空")

    t_idx = s_idx = None
    merged = {}
    data_lines = 0

    for lineno, line in enumerate(text.splitlines(), start=1):
        cells = _split_row(line)
        if cells is None:
            continue
        header = _parse_header(cells)
        if header is not None:
            t_idx, s_idx = header
            continue
        if t_idx is None:  # 尚未遇到表头，忽略表格外的其它表格/说明
            continue
        if _is_separator(cells):
            continue

        if len(cells) != 2:
            raise MdInputError(f"第 {lineno} 行表格必须恰好两列（ticker / shares）")
        raw_ticker = cells[t_idx]
        raw_shares = cells[s_idx]
        if not raw_ticker:
            raise MdInputError(f"第 {lineno} 行 ticker 为空")
        ticker = normalize_symbol(raw_ticker)
        if not _valid_ticker(ticker):
            raise MdInputError(f"第 {lineno} 行 ticker 非法: {raw_ticker!r}")
        shares = _parse_shares(raw_shares, lineno)
        total = merged.get(ticker, 0.0) + shares
        if not math.isfinite(total):
            raise MdInputError(f"第 {lineno} 行 shares 累加后溢出，请检查数值量级")
        merged[ticker] = total
        data_lines += 1

    if t_idx is None:
        raise MdInputError("未找到有效表头，应为: | ticker | shares |")
    if not data_lines:
        raise MdInputError("Markdown 表格无有效持仓行")
    return [{"ticker": t, "shares": s} for t, s in merged.items()]


def md_to_csv_text(text):
    """把 Markdown 表格规范化为 ``ticker,shares`` CSV 文本（含表头）。"""
    rows = parse_portfolio_md(text)
    lines = ["ticker,shares"]
    lines += [f"{r['ticker']},{r['shares']}" for r in rows]
    return "\n".join(lines) + "\n"
