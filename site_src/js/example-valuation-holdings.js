// 静态示例数据：估值响应 input（8 只持仓行 + 组合级标量）。
// 经典脚本顶层 const；由 app-bootstrap.js 组装为 EXAMPLE_VALUATION_RESULT.input。
// 由真实 /portfolio-value 响应固化，仅删除渲染链不读取的 C 类字段；保留字段值逐字不变。无 fetch / 无业务逻辑。
const EXAMPLE_VALUATION_INPUT = {
  "holdings": [
    {
      "ticker": "GLD",
      "raw_ticker": "GLD",
      "normalized_ticker": "GLD",
      "resolved_ticker": "GLD",
      "shares": 100.0,
      "valuation_status": "valued",
      "dropped": false,
      "drop_reason": null,
      "price": 352.48,
      "native_price": 352.48,
      "native_currency": "USD",
      "currency": "USD",
      "market_value_native": 35248.0,
      "market_value_usd": 35248.0,
      "market_value_display": 276555.81,
      "weight": 9.82,
      "price_as_of": "2026-11-17",
      "market_state": null,
      "price_source": "fresh_cache",
      "name": "SPDR Gold Shares",
      "exchange": "PCX",
      "exchange_label": "NYSEArca",
      "quote_type": "ETF",
      "sector_breakdown": null,
      "identity_status": "valid",
      "price_status": "valid",
      "currency_status": "valid",
      "sector_status": "fetch_failed"
    },
    {
      "ticker": "QQQ",
      "raw_ticker": "QQQ",
      "normalized_ticker": "QQQ",
      "resolved_ticker": "QQQ",
      "shares": 200.0,
      "valuation_status": "valued",
      "dropped": false,
      "drop_reason": null,
      "price": 656.95,
      "native_price": 656.95,
      "native_currency": "USD",
      "currency": "USD",
      "market_value_native": 131390.0,
      "market_value_usd": 131390.0,
      "market_value_display": 1030885.94,
      "weight": 36.61,
      "price_as_of": "2026-11-17",
      "market_state": null,
      "price_source": "fresh_cache",
      "name": "Invesco QQQ Trust, Series 1",
      "exchange": "NGM",
      "exchange_label": "NasdaqGM",
      "quote_type": "ETF",
      "sector_breakdown": [
        {
          "sector": "consumer_cyclical",
          "weight": 0.1104
        },
        {
          "sector": "basic_materials",
          "weight": 0.0107
        },
        {
          "sector": "consumer_defensive",
          "weight": 0.0679
        },
        {
          "sector": "technology",
          "weight": 0.5801
        },
        {
          "sector": "communication_services",
          "weight": 0.1109
        },
        {
          "sector": "financial_services",
          "weight": 0.0022
        },
        {
          "sector": "utilities",
          "weight": 0.0117999995
        },
        {
          "sector": "industrials",
          "weight": 0.052600004
        },
        {
          "sector": "energy",
          "weight": 0.0050999997
        },
        {
          "sector": "healthcare",
          "weight": 0.0482
        }
      ],
      "identity_status": "valid",
      "price_status": "valid",
      "currency_status": "valid",
      "sector_status": "valid"
    },
    {
      "ticker": "VTI",
      "raw_ticker": "VTI",
      "normalized_ticker": "VTI",
      "resolved_ticker": "VTI",
      "shares": 150.0,
      "valuation_status": "valued",
      "dropped": false,
      "drop_reason": null,
      "price": 360.19,
      "native_price": 360.19,
      "native_currency": "USD",
      "currency": "USD",
      "market_value_native": 54028.5,
      "market_value_usd": 54028.5,
      "market_value_display": 423907.61,
      "weight": 15.06,
      "price_as_of": "2026-11-17",
      "market_state": null,
      "price_source": "fresh_cache",
      "name": "Vanguard Morningstar Total Stoc",
      "exchange": "PCX",
      "exchange_label": "NYSEArca",
      "quote_type": "ETF",
      "sector_breakdown": [
        {
          "sector": "realestate",
          "weight": 0.0226
        },
        {
          "sector": "consumer_cyclical",
          "weight": 0.0916
        },
        {
          "sector": "basic_materials",
          "weight": 0.0183
        },
        {
          "sector": "consumer_defensive",
          "weight": 0.0468
        },
        {
          "sector": "technology",
          "weight": 0.35900003
        },
        {
          "sector": "communication_services",
          "weight": 0.078600004
        },
        {
          "sector": "financial_services",
          "weight": 0.123500004
        },
        {
          "sector": "utilities",
          "weight": 0.0209
        },
        {
          "sector": "industrials",
          "weight": 0.0885
        },
        {
          "sector": "energy",
          "weight": 0.040799998
        },
        {
          "sector": "healthcare",
          "weight": 0.1093
        }
      ],
      "identity_status": "valid",
      "price_status": "valid",
      "currency_status": "valid",
      "sector_status": "valid"
    },
    {
      "ticker": "TLT",
      "raw_ticker": "TLT",
      "normalized_ticker": "TLT",
      "resolved_ticker": "TLT",
      "shares": 120.0,
      "valuation_status": "valued",
      "dropped": false,
      "drop_reason": null,
      "price": 79.55,
      "native_price": 79.55,
      "native_currency": "USD",
      "currency": "USD",
      "market_value_native": 9546.0,
      "market_value_usd": 9546.0,
      "market_value_display": 74897.92,
      "weight": 2.66,
      "price_as_of": "2026-11-17",
      "market_state": null,
      "price_source": "fresh_cache",
      "name": "iShares 20+ Year Treasury Bond ",
      "exchange": "NGM",
      "exchange_label": "NasdaqGM",
      "quote_type": "ETF",
      "sector_breakdown": null,
      "identity_status": "valid",
      "price_status": "valid",
      "currency_status": "valid",
      "sector_status": "fetch_failed"
    },
    {
      "ticker": "HYG",
      "raw_ticker": "HYG",
      "normalized_ticker": "HYG",
      "resolved_ticker": "HYG",
      "shares": 300.0,
      "valuation_status": "valued",
      "dropped": false,
      "drop_reason": null,
      "price": 76.63,
      "native_price": 76.63,
      "native_currency": "USD",
      "currency": "USD",
      "market_value_native": 22989.0,
      "market_value_usd": 22989.0,
      "market_value_display": 180371.69,
      "weight": 6.41,
      "price_as_of": "2026-11-17",
      "market_state": null,
      "price_source": "fresh_cache",
      "name": "iShares iBoxx $ High Yield Corp",
      "exchange": "PCX",
      "exchange_label": "NYSEArca",
      "quote_type": "ETF",
      "sector_breakdown": [
        {
          "sector": "realestate",
          "weight": 0.0041
        },
        {
          "sector": "utilities",
          "weight": 0.9959
        }
      ],
      "identity_status": "valid",
      "price_status": "valid",
      "currency_status": "valid",
      "sector_status": "valid"
    },
    {
      "ticker": "EEM",
      "raw_ticker": "EEM",
      "normalized_ticker": "EEM",
      "resolved_ticker": "EEM",
      "shares": 400.0,
      "valuation_status": "valued",
      "dropped": false,
      "drop_reason": null,
      "price": 58.27,
      "native_price": 58.27,
      "native_currency": "USD",
      "currency": "USD",
      "market_value_native": 23308.0,
      "market_value_usd": 23308.0,
      "market_value_display": 182874.57,
      "weight": 6.49,
      "price_as_of": "2026-11-17",
      "market_state": null,
      "price_source": "fresh_cache",
      "name": "iShares MSCI Emerging Index Fun",
      "exchange": "PCX",
      "exchange_label": "NYSEArca",
      "quote_type": "ETF",
      "sector_breakdown": [
        {
          "sector": "realestate",
          "weight": 0.010199999
        },
        {
          "sector": "consumer_cyclical",
          "weight": 0.0777
        },
        {
          "sector": "basic_materials",
          "weight": 0.053400002
        },
        {
          "sector": "consumer_defensive",
          "weight": 0.026500002
        },
        {
          "sector": "technology",
          "weight": 0.4191
        },
        {
          "sector": "communication_services",
          "weight": 0.060100004
        },
        {
          "sector": "financial_services",
          "weight": 0.20809999
        },
        {
          "sector": "utilities",
          "weight": 0.0187
        },
        {
          "sector": "industrials",
          "weight": 0.0582
        },
        {
          "sector": "energy",
          "weight": 0.038399998
        },
        {
          "sector": "healthcare",
          "weight": 0.0296
        }
      ],
      "identity_status": "valid",
      "price_status": "valid",
      "currency_status": "valid",
      "sector_status": "valid"
    },
    {
      "ticker": "IWM",
      "raw_ticker": "IWM",
      "normalized_ticker": "IWM",
      "resolved_ticker": "IWM",
      "shares": 250.0,
      "valuation_status": "valued",
      "dropped": false,
      "drop_reason": null,
      "price": 269.05,
      "native_price": 269.05,
      "native_currency": "USD",
      "currency": "USD",
      "market_value_native": 67262.5,
      "market_value_usd": 67262.5,
      "market_value_display": 527741.57,
      "weight": 18.74,
      "price_as_of": "2026-11-17",
      "market_state": null,
      "price_source": "fresh_cache",
      "name": "iShares Russell 2000 Index Fund",
      "exchange": "PCX",
      "exchange_label": "NYSEArca",
      "quote_type": "ETF",
      "sector_breakdown": [
        {
          "sector": "realestate",
          "weight": 0.065
        },
        {
          "sector": "consumer_cyclical",
          "weight": 0.0908
        },
        {
          "sector": "basic_materials",
          "weight": 0.041100003
        },
        {
          "sector": "consumer_defensive",
          "weight": 0.025999999
        },
        {
          "sector": "technology",
          "weight": 0.1402
        },
        {
          "sector": "communication_services",
          "weight": 0.0223
        },
        {
          "sector": "financial_services",
          "weight": 0.18190001
        },
        {
          "sector": "utilities",
          "weight": 0.028499998
        },
        {
          "sector": "industrials",
          "weight": 0.1265
        },
        {
          "sector": "energy",
          "weight": 0.067600004
        },
        {
          "sector": "healthcare",
          "weight": 0.21030001
        }
      ],
      "identity_status": "valid",
      "price_status": "valid",
      "currency_status": "valid",
      "sector_status": "valid"
    },
    {
      "ticker": "DBC",
      "raw_ticker": "DBC",
      "normalized_ticker": "DBC",
      "resolved_ticker": "DBC",
      "shares": 500.0,
      "valuation_status": "valued",
      "dropped": false,
      "drop_reason": null,
      "price": 30.19,
      "native_price": 30.19,
      "native_currency": "USD",
      "currency": "USD",
      "market_value_native": 15095.0,
      "market_value_usd": 15095.0,
      "market_value_display": 118435.37,
      "weight": 4.21,
      "price_as_of": "2026-11-17",
      "market_state": null,
      "price_source": "fresh_cache",
      "name": "Invesco DB Commodity Index Trac",
      "exchange": "PCX",
      "exchange_label": "NYSEArca",
      "quote_type": "ETF",
      "sector_breakdown": null,
      "identity_status": "valid",
      "price_status": "valid",
      "currency_status": "valid",
      "sector_status": "fetch_failed"
    }
  ],
  "total_value": 2815670.48,
  "total_value_usd": 358867.0,
  "valuation_status": "ok",
  "valuation_completeness": "complete",
  "valued_count": 8,
  "total_count": 8
};
