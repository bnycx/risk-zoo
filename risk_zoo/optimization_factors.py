"""optimization_factors.py — 因子收益构造（复用网站 optimize.py FACTOR_DEFS）。

逐字沿用网站口径：9 因子 = 12 ETF 月度价差（optimize.py:63-77,214-225）；
月收益 resample("ME").last().pct_change(fill_method=None)；factor = ret(long) - ret(short)；
listwise dropna。仅用 market_prices.download_closes（无缓存/DB），不引入代理/篮子。
"""

import pandas as pd

from risk_zoo.market_prices import download_closes, target_window

FACTOR_PROXY_TICKERS = [
    "VTI", "BIL", "MCHI", "IWD", "IWF", "MTUM", "TLT", "HYG", "IEI", "DBC", "GLD", "EWH",
]
FACTOR_DEFS = [
    ("US_MARKET", "VTI", "BIL"),
    ("CHINA_US", "MCHI", "VTI"),
    ("HK_CHINA", "EWH", "MCHI"),
    ("VALUE", "IWD", "IWF"),
    ("MOMENTUM", "MTUM", "VTI"),
    ("TERM", "TLT", "BIL"),
    ("CREDIT_PROXY", "HYG", "IEI"),
    ("COMMODITY", "DBC", "BIL"),
    ("GOLD", "GLD", "BIL"),
]
FACTOR_LABELS = {
    "US_MARKET": "美国市场", "CHINA_US": "中国/美国", "HK_CHINA": "香港/中国",
    "VALUE": "价值/成长", "MOMENTUM": "动量", "TERM": "期限",
    "CREDIT_PROXY": "信用代理", "COMMODITY": "广义商品", "GOLD": "黄金",
}
FACTOR_CONSTRUCTIONS = {name: f"{long} − {short}" for name, long, short in FACTOR_DEFS}
FACTOR_POOL_VERSION = "china_hk_us_v1"
FACTOR_MIN_OBS = 120


def build_factor_returns(*, years=10, now=None, yf_download=None):
    """下载 12 ETF 并构造 9 因子月收益 DataFrame（列=因子名，index=月末）。

    返回 (factor_rets DataFrame, error str|None)；失败/不足返回空 DataFrame + 原因。
    """
    start, end, _ = target_window(now=now, years=years)
    closes = download_closes(FACTOR_PROXY_TICKERS, start, end, yf_download=yf_download)
    if closes is None or closes.empty:
        return pd.DataFrame(), "因子代理行情下载失败"
    missing = [t for t in FACTOR_PROXY_TICKERS if t not in closes.columns]
    if missing:
        return pd.DataFrame(), f"因子代理缺失: {missing}"
    closes = closes[FACTOR_PROXY_TICKERS].dropna(how="all")
    monthly = closes.resample("ME").last().pct_change(fill_method=None)
    factor_rets = pd.DataFrame(index=monthly.index)
    for name, long, short in FACTOR_DEFS:
        factor_rets[name] = (monthly[long] if short is None
                             else monthly[long] - monthly[short])
    factor_rets = factor_rets.dropna(how="any")
    if factor_rets.empty:
        return pd.DataFrame(), "因子收益序列为空（可能历史不足）"
    return factor_rets, None
