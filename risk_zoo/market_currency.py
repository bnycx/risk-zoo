"""market_currency.py — 报价币种识别 + FX USD 中枢换算（开源版，无缓存/DB）。

逐字沿用网站口径：
  - currency_metadata.py:39-47,189-202,235-279：支持币种、辅币单位拆分、解析优先级；
  - fx.py:85-97,149-167,343-380：双主盘白名单、交叉盘硬禁、合理性区间、USD 桥接。
无法解析的币种显式失败，绝不静默回落 USD；FX 抓取失败抛 FxUnavailable。
"""

import json
import re
import urllib.parse
import urllib.request
from dataclasses import dataclass, asdict

SUPPORTED_CURRENCIES = ("USD", "HKD", "CNY")
MINOR_UNITS = {
    "GBP": ("GBP", 0.01), "GBX": ("GBP", 0.01),
    "ILA": ("ILS", 0.01), "ZAC": ("ZAR", 0.01),
}
PRIMARY_PAIRS = ("USDHKD=X", "USDCNY=X")
BANNED_PAIRS = ("CNYHKD=X", "HKDCNY=X", "CNYUSD=X", "HKDUSD=X")
SANITY_RANGE = {"USDHKD=X": (5.0, 12.0), "USDCNY=X": (3.0, 15.0)}
_HTTP_TIMEOUT = 10
_RE_ISO_LIKE = re.compile(r"^[A-Za-z]{3,4}$")
_RE_HK_RMB = re.compile(r"^8\d{4}(\.HK)?$")
_RE_HK = re.compile(r"^\d{4,5}(\.HK)?$")
_RE_CN_A = re.compile(r"^\d{6}\.(SS|SZ)$")
_RE_CRYPTO = re.compile(r"^[A-Z0-9]{2,10}-USD$")
_RE_US = re.compile(r"^[A-Z][A-Z0-9\-]{0,9}$")


class UnsupportedCurrency(ValueError):
    def __init__(self, ticker, reason, currency=None):
        self.ticker, self.reason, self.currency = ticker, reason, currency
        super().__init__(f"{ticker}: {reason}" + (f" (currency={currency})" if currency else ""))


class FxUnavailable(RuntimeError):
    pass


@dataclass(frozen=True)
class CurrencySpec:
    ticker: str
    currency: str
    unit_scale: float
    quote_unit: str
    source: str
    supported: bool
    reason: str = ""

    def to_dict(self):
        return asdict(self)

    def settlement_price(self, quoted_price):
        """报价 → 结算货币计价价格（唯一允许做单位换算的入口）。"""
        if not self.supported:
            raise UnsupportedCurrency(self.ticker, self.reason, self.currency)
        return float(quoted_price) * self.unit_scale


@dataclass(frozen=True)
class FxSnapshot:
    usd_hkd: float
    usd_cny: float
    as_of: str
    source: str
    degraded: bool = False
    age_days: float = 0.0

    def to_dict(self):
        return {
            "usd_hkd": round(self.usd_hkd, 6),
            "usd_cny": round(self.usd_cny, 6),
            "as_of": self.as_of,
            "source": self.source,
            "degraded": self.degraded,
            "age_days": round(self.age_days, 4),
        }


def _split_unit(raw_currency):
    """原始报价单位 → (ISO 结算货币, 乘数)。逐字沿用网站 currency_metadata.py:189-202。"""
    s = (raw_currency or "").strip()
    up = s.upper()
    if up in ("ILA", "GBX"):
        return MINOR_UNITS[up]
    if len(s) == 3 and s[:2].isupper() and s[2].islower() and up in MINOR_UNITS:
        return MINOR_UNITS[up]
    return up, 1.0


def _fetch_chart_meta(ticker):
    """Yahoo chart meta；失败返回 None（不抛、不缓存）。沿用网站 currency_metadata.py:171-186。"""
    try:
        url = ("https://query1.finance.yahoo.com/v8/finance/chart/"
               + urllib.parse.quote(ticker) + "?interval=1d&range=5d")
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=_HTTP_TIMEOUT) as resp:
            payload = json.loads(resp.read())
        return payload["chart"]["result"][0].get("meta", {})
    except Exception:
        return None


def resolve_currency(ticker, fetcher=None):
    """解析报价币种 → CurrencySpec（永不抛异常，失败用 supported=False 表达）。

    优先级：元数据 Yahoo chart meta.currency → 受控后缀白名单 → 显式失败。
    与网站 currency_metadata.py:235-279 一致（网站第 1 级覆盖表当前为空，第 2/3 级在此合并）。
    """
    sym = (ticker or "").strip().upper()
    if not sym:
        return CurrencySpec("", None, 1.0, "", "invalid", False, "empty_ticker")
    meta = (fetcher or _fetch_chart_meta)(sym)
    raw = meta.get("currency") if isinstance(meta, dict) else None
    if isinstance(raw, str) and _RE_ISO_LIKE.match(raw):
        cur, scale = _split_unit(raw)
        ok = cur in SUPPORTED_CURRENCIES
        return CurrencySpec(sym, cur, scale, raw, "metadata", ok,
                            "" if ok else "unsupported_currency")
    cur = _suffix_rule(sym)
    if cur:
        return CurrencySpec(sym, cur, 1.0, cur, "suffix", cur in SUPPORTED_CURRENCIES,
                            "" if cur in SUPPORTED_CURRENCIES else "unsupported_currency")
    return CurrencySpec(sym, None, 1.0, "", "unresolved", False, "currency_unresolved")


def _suffix_rule(sym):
    if _RE_HK_RMB.match(sym):
        return "CNY"
    if _RE_HK.match(sym):
        return "HKD"
    if _RE_CN_A.match(sym):
        return "CNY"
    if _RE_CRYPTO.match(sym):
        return "USD"
    if "." not in sym and _RE_US.match(sym):
        return "USD"
    return None


def _valid_rate(pair, value):
    try:
        v = float(value)
    except (TypeError, ValueError):
        return False
    lo, hi = SANITY_RANGE[pair]
    return lo < v < hi


def _fetch_pair(pair, fetcher=None):
    """抓一对主盘现价，失败/越界返回 None。沿用网站 fx.py:224-236。"""
    meta = (fetcher or _fetch_chart_meta)(pair)
    if not isinstance(meta, dict):
        return None
    rate_value = meta.get("regularMarketPrice") or meta.get("previousClose")
    return float(rate_value) if _valid_rate(pair, rate_value) else None


def get_snapshot(fetcher=None):
    """抓齐两对主盘 → FxSnapshot；任一腿不可用 → FxUnavailable（绝不伪造）。"""
    uh = _fetch_pair("USDHKD=X", fetcher)
    uc = _fetch_pair("USDCNY=X", fetcher)
    if uh is None or uc is None:
        raise FxUnavailable("USDHKD=X / USDCNY=X 至少一腿不可用，拒绝估值")
    return FxSnapshot(uh, uc, "live", "live")


def rate(src, dst, snapshot):
    """src → dst 乘数（纯函数，只读 snapshot）。逐字沿用网站 fx.py:343-368。"""
    s, d = (src or "").strip().upper(), (dst or "").strip().upper()
    if s not in SUPPORTED_CURRENCIES or d not in SUPPORTED_CURRENCIES:
        raise ValueError(f"unsupported currency: {src}->{dst}")
    if s == d:
        return 1.0
    if snapshot is None:
        raise FxUnavailable(f"fx_unavailable: no snapshot for {s}->{d}")
    uh, uc = float(snapshot.usd_hkd), float(snapshot.usd_cny)
    return {
        ("USD", "HKD"): uh, ("HKD", "USD"): 1.0 / uh,
        ("USD", "CNY"): uc, ("CNY", "USD"): 1.0 / uc,
        ("CNY", "HKD"): uh / uc, ("HKD", "CNY"): uc / uh,
    }[(s, d)]


def to_usd(amount, src, snapshot):
    """任意支持币种 → USD（估值中枢入口）。"""
    return float(amount) * rate(src, "USD", snapshot)
