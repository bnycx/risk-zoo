"""valuation_distribution.py — 四类分布输入的诚实构造（含缺失标注）。

网站四张 Treemap 的数据来源（前端 treemap-cv-adapt.js:36-61,110-112）：
  - 持仓分布：input.holdings[].market_value_usd / weight —— 可真实计算；
  - 市场分布：holdings[].exchange / exchange_label —— 由身份 provider 提供，
    前端契约明确「缺失一律 null，绝不按 ticker/币种/名称推断 exchange」
    （treemap-cv-adapt.js:34,71-75）；
  - 行业分布：holdings[].sector_breakdown —— 由行业 provider 提供；
  - 个股敞口：顶层 fund_top_holdings —— 由基金成分 provider 提供。

开源版 P2-A 未提供身份/行业/基金成分数据源，因此这三类分布输出**空结构 +
data_status=unavailable**，字段保持 null，不推断、不伪造成分或权重。
"""

HOLDINGS = "holdings"
MARKET = "listing_market"
SECTOR = "sector_exposure"
LOOKTHROUGH = "fund_top_holdings"


def _holdings_distribution(rows, total_usd):
    """持仓分布：按市值权重（百分数），与网站 input.holdings 同口径。"""
    out = []
    for row in rows:
        if row["dropped"] or row["market_value_usd"] is None:
            continue
        out.append({
            "ticker": row["ticker"],
            "market_value_usd": row["market_value_usd"],
            "weight": row["weight"],
        })
    out.sort(key=lambda x: x["market_value_usd"], reverse=True)
    return {"data_status": "ok", "basis": "USD", "total_usd": total_usd, "items": out}


def build_distributions(rows, total_usd, *, sector_available=False,
                        identity_available=False, fund_available=False):
    """返回四类分布输入；无 provider 的类别显式 unavailable，不伪造。

    参数中的 *_available 由调用方按是否接入相应 provider 决定；本阶段均传 False，
    因为 P2-A 只提供行情/币种/FX，不提供身份/行业/基金成分数据。
    """
    identity = (_identity_block(rows) if identity_available
                else _unavailable("identity_provider_absent"))
    sector = (_sector_block(rows) if sector_available
              else _unavailable("sector_provider_absent"))
    fund = ({} if fund_available
            else _unavailable("fund_holdings_provider_absent"))
    return {
        HOLDINGS: _holdings_distribution(rows, total_usd),
        MARKET: identity,
        SECTOR: sector,
        LOOKTHROUGH: fund,
    }


def _unavailable(reason):
    return {"data_status": "unavailable", "reason": reason, "items": []}


def _identity_block(rows):
    """仅在身份 provider 可用时按 exchange 聚合；缺失 exchange 显式标注。"""
    buckets = {}
    missing = []
    for r in rows:
        if r["dropped"]:
            continue
        ex = r.get("exchange")
        if not ex:
            missing.append(r["ticker"])
            continue
        buckets[ex] = buckets.get(ex, 0.0) + (r["market_value_usd"] or 0.0)
    items = [{"exchange": k, "market_value_usd": round(v, 2)}
             for k, v in sorted(buckets.items(), key=lambda kv: kv[1], reverse=True)]
    return {"data_status": "ok", "items": items, "missing_exchange": missing}


def _sector_block(rows):
    """仅在行业 provider 可用时按 sector_breakdown 聚合；此处不推断行业。"""
    buckets = {}
    missing = []
    for r in rows:
        if r["dropped"]:
            continue
        sb = r.get("sector_breakdown")
        if not sb:
            missing.append(r["ticker"])
            continue
        for name, weight in _as_sector_items(sb):
            buckets[name] = buckets.get(name, 0.0) + (r["market_value_usd"] or 0.0) * weight
    items = [{"sector": k, "market_value_usd": round(v, 2)}
             for k, v in sorted(buckets.items(), key=lambda kv: kv[1], reverse=True)]
    return {"data_status": "ok", "items": items, "missing_sector": missing}


def _as_sector_items(sb):
    """兼容 sector_breakdown 的两种真实形态：dict{name:weight} 或 list of {name,weight}。"""
    if isinstance(sb, dict):
        return [(str(k), float(v)) for k, v in sb.items() if _finite(v)]
    if isinstance(sb, list):
        return [(str(d.get("name")), float(d.get("weight")))
                for d in sb if isinstance(d, dict)
                and d.get("name") is not None and _finite(d.get("weight"))]
    return []


def _finite(v):
    import math
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)
