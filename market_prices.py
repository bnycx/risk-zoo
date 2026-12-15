"""market_prices.py — yfinance 复权收盘价下载（开源版，无缓存/DB/网络服务）。

复权口径、返回形态处理与 fail-closed 校验逐字沿用网站
public/ygy_portfolio/market_vintage.py::download_closes（:48-101）。

窗口默认值 years=10（网站 data.py:88 / optimization_service.py:33），
end 取最近完整自然月的下月第一天（网站 market_vintage.py:338-340,355）。
"""

from datetime import date, timedelta

import pandas as pd

DEFAULT_YEARS = 10


def target_window(now=None, years=DEFAULT_YEARS):
    """返回 (start, end, required_vintage)。

    end = 最近完整自然月的下月第一天（排他）；start = end - (years*365.25+30) 天；
    required_vintage = 最近完整月 YYYY-MM。与网站 compute_target_month_window +
    market_vintage.py:355 的 start_full 口径一致。
    """
    today = now or date.today()
    first_of_this_month = today.replace(day=1)
    end = first_of_this_month            # 排他上界 = 当前月第一天
    prev_month_end = end - timedelta(days=1)
    required_v = prev_month_end.strftime("%Y-%m")  # 最近完整月 = 当前月减一
    start = end - timedelta(days=int(years * 365.25) + 30)
    return start, end, required_v


def download_closes(tickers, start, end, yf_download=None):
    """下载复权收盘价，返回列为 ticker 的 DataFrame 或 None（失败/空）。

    与网站 download_closes 一致处理三种真实返回形态：
      1. 多 ticker MultiIndex [字段, ticker] → 取 Close 层；
      2. 单 ticker 平列 OHLCV → Close 重命名请求 ticker（不静默剔除）；
      3. 注入测试 DataFrame（列已是 ticker）→ 原样保留。
    解析后必须含请求的收盘价列，否则 fail-closed 返回 None。
    """
    if not tickers:
        return None
    if yf_download is not None:
        df = yf_download(tickers, start, end)
    else:
        import yfinance as yf
        df = yf.download(
            tickers,
            start=start.strftime("%Y-%m-%d"),
            end=end.strftime("%Y-%m-%d"),
            auto_adjust=True, actions=False, progress=False, threads=False,
        )
    if df is None or (isinstance(df, pd.DataFrame) and df.empty):
        return None
    if isinstance(df.columns, pd.MultiIndex):
        closes = df.xs("Close", level=0, axis=1)
    elif len(tickers) == 1 and list(df.columns) == ["Open", "High", "Low",
                                                     "Close", "Volume"]:
        closes = df[["Close"]].rename(columns={"Close": tickers[0]})
    else:
        closes = df
    closes = closes.dropna(how="all")
    if closes.empty:
        return None
    has_requested = bool(set(closes.columns) & set(tickers))
    has_close_layer = "Close" in list(closes.columns)
    if not (has_requested or has_close_layer):
        return None
    # 按输入首次出现序重排（网站 data.py:76-85 _reorder_requested_columns），
    # 保证 asset_order 与 CSV 顺序一致；仅改列序，不改任何价格值。
    order = [t for t in dict.fromkeys(tickers) if t in closes.columns]
    return closes[order]
