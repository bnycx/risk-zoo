"""market_input.py — P2-A 编排入口：CSV + yfinance → 标准化持仓/行情数据。

仅产出后续计算模块所需的数据（holdings / closes / currency / fx），
不生成 results.json，不实现任何分析模块，不写缓存/DB。
数据结构字段名与网站 Python 计算入口对齐（closes 列为 ticker、CurrencySpec.to_dict、
FxSnapshot.to_dict），便于后续直接复用网站纯计算模块。
"""

from risk_zoo.portfolio_csv import parse_portfolio_csv
from risk_zoo.market_prices import DEFAULT_YEARS, download_closes, target_window
from risk_zoo.market_currency import (CurrencySpec, FxSnapshot, get_snapshot,
                             resolve_currency, to_usd)


def load_holdings(csv_text):
    """CSV 文本 → 标准化持仓列表（ticker, shares）。"""
    return parse_portfolio_csv(csv_text)


def build_market_data(csv_text, *, years=DEFAULT_YEARS, now=None,
                      yf_download=None, meta_fetcher=None, fx_fetcher=None,
                      with_fx=True):
    """返回标准化 dict：holdings / closes / currencies / fx / meta。

    - closes：DataFrame（DatetimeIndex，列为 ticker，复权收盘价）；
    - currencies：{ticker: CurrencySpec.to_dict()}；
    - fx：FxSnapshot.to_dict() 或 None（with_fx=False 时为 None）；
    - meta：as_of / required_vintage / start / end / years / failed_tickers。
    下载失败或历史不足的 ticker 记录进 failed_tickers，不伪造价格。
    """
    holdings = load_holdings(csv_text)
    tickers = [h["ticker"] for h in holdings]
    start, end, required_v = target_window(now=now, years=years)

    closes = download_closes(tickers, start, end, yf_download=yf_download)
    failed = []
    for t in tickers:
        if closes is None or t not in closes.columns or closes[t].dropna().empty:
            failed.append(t)

    currencies = {}
    for t in tickers:
        spec = resolve_currency(t, fetcher=meta_fetcher)
        currencies[t] = spec.to_dict()

    fx = None
    if with_fx:
        fx = get_snapshot(fetcher=fx_fetcher).to_dict()

    return {
        "holdings": holdings,
        "closes": closes,
        "currencies": currencies,
        "fx": fx,
        "meta": {
            "years": years,
            "start": start.isoformat(),
            "end": end.isoformat(),
            "required_vintage": required_v,
            "failed_tickers": failed,
            "as_of": required_v,
        },
    }


def to_usd_value(ticker, quoted_price, market_data):
    """报价 → USD 市值单价（供后续计算复用）；币种不支持或 FX 缺失时抛异常。"""
    spec_d = market_data["currencies"][ticker]
    spec = CurrencySpec(**spec_d)
    settlement = spec.settlement_price(quoted_price)
    from risk_zoo.market_currency import FxSnapshot
    snap = FxSnapshot(**market_data["fx"]) if market_data.get("fx") else None
    return to_usd(settlement, spec.currency, snap)
