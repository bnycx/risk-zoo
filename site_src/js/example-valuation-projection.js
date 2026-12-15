// 静态示例数据（穿透视图：基金前十大持仓 + 代表关系市值投影）。
// 经典脚本顶层 const；按 index.html 顺序位于 holdings 数据之后、app-bootstrap.js 之前。
// 本文件末组装 EXAMPLE_VALUATION_RESULT（与真实 /portfolio-value 响应同形状）；无 fetch / 无业务逻辑。
const EXAMPLE_VALUATION_FUND_TOP_HOLDINGS = {
  "GLD": [],
  "QQQ": [
    {
      "symbol": "AAPL",
      "name": "Apple Inc",
      "weight": 0.0815917
    },
    {
      "symbol": "NVDA",
      "name": "NVIDIA Corp",
      "weight": 0.080005705
    },
    {
      "symbol": "MSFT",
      "name": "Microsoft Corp",
      "weight": 0.062867396
    },
    {
      "symbol": "MU",
      "name": "Micron Technology Inc",
      "weight": 0.0447466
    },
    {
      "symbol": "AMZN",
      "name": "Amazon.com Inc",
      "weight": 0.0420532
    },
    {
      "symbol": "AMD",
      "name": "Advanced Micro Devices Inc",
      "weight": 0.0369033
    },
    {
      "symbol": "TSLA",
      "name": "Tesla Inc",
      "weight": 0.0340695
    },
    {
      "symbol": "META",
      "name": "Meta Platforms Inc Class A",
      "weight": 0.029663898
    },
    {
      "symbol": "WMT",
      "name": "Walmart Inc",
      "weight": 0.026898898
    },
    {
      "symbol": "GOOGL",
      "name": "Alphabet Inc Class A",
      "weight": 0.026636802
    }
  ],
  "VTI": [
    {
      "symbol": "AAPL",
      "name": "Apple Inc",
      "weight": 0.0691479
    },
    {
      "symbol": "NVDA",
      "name": "NVIDIA Corp",
      "weight": 0.0644133
    },
    {
      "symbol": "MSFT",
      "name": "Microsoft Corp",
      "weight": 0.053281397
    },
    {
      "symbol": "AMZN",
      "name": "Amazon.com Inc",
      "weight": 0.0320784
    },
    {
      "symbol": "GOOGL",
      "name": "Alphabet Inc Class A",
      "weight": 0.0226121
    },
    {
      "symbol": "AVGO",
      "name": "Broadcom Inc",
      "weight": 0.021328699
    },
    {
      "symbol": "META",
      "name": "Meta Platforms Inc Class A",
      "weight": 0.018645
    },
    {
      "symbol": "GOOG",
      "name": "Alphabet Inc Class C",
      "weight": 0.017934099
    },
    {
      "symbol": "LLY",
      "name": "Eli Lilly and Co",
      "weight": 0.0165112
    },
    {
      "symbol": "TSLA",
      "name": "Tesla Inc",
      "weight": 0.0155022
    }
  ],
  "TLT": [],
  "HYG": [
    {
      "symbol": "XTSLA",
      "name": "BlackRock Cash Funds Treasury SL Agency",
      "weight": 0.0105714
    }
  ],
  "EEM": [
    {
      "symbol": "2330.TW",
      "name": "Taiwan Semiconductor Manufacturing Co Ltd",
      "weight": 0.1584281
    },
    {
      "symbol": "005930.KQ",
      "name": "Samsung Electronics Co Ltd",
      "weight": 0.0697628
    },
    {
      "symbol": "000660.KQ",
      "name": "SK hynix Inc",
      "weight": 0.0519232
    },
    {
      "symbol": "0700.HK",
      "name": "Tencent Holdings Ltd",
      "weight": 0.0265324
    },
    {
      "symbol": "9988.HK",
      "name": "Alibaba Group Holding Ltd Ordinary Shares",
      "weight": 0.0183569
    },
    {
      "symbol": "2454.TW",
      "name": "MediaTek Inc",
      "weight": 0.015335601
    },
    {
      "symbol": "00939",
      "name": "China Construction Bank Corp Class H",
      "weight": 0.0097377
    },
    {
      "symbol": "2317.TW",
      "name": "Hon Hai Precision Industry Co Ltd",
      "weight": 0.0081695
    },
    {
      "symbol": "HDFCBANK.NS",
      "name": "HDFC Bank Ltd",
      "weight": 0.0073559
    }
  ],
  "IWM": [
    {
      "symbol": "GKOS",
      "name": "Glaukos Corp",
      "weight": 0.0046017
    },
    {
      "symbol": "BTSG",
      "name": "BrightSpring Health Services Inc",
      "weight": 0.0037843
    },
    {
      "symbol": "FROG",
      "name": "JFrog Ltd Ordinary Shares",
      "weight": 0.0034616
    },
    {
      "symbol": "TWST",
      "name": "Twist Bioscience Corp",
      "weight": 0.0033997
    },
    {
      "symbol": "MOG-A",
      "name": "Moog Inc Class A",
      "weight": 0.003375
    },
    {
      "symbol": "UMBF",
      "name": "UMB Financial Corp",
      "weight": 0.0033387
    },
    {
      "symbol": "VSAT",
      "name": "Viasat Inc",
      "weight": 0.0033331001
    },
    {
      "symbol": "SM",
      "name": "SM Energy Co",
      "weight": 0.0033111
    },
    {
      "symbol": "EAT",
      "name": "Brinker International Inc",
      "weight": 0.0030979
    },
    {
      "symbol": "RHP",
      "name": "Ryman Hospitality Properties Inc",
      "weight": 0.0030308
    }
  ],
  "DBC": [
    {
      "symbol": "AGPXX",
      "name": "Invesco Shrt-Trm Inv Gov&Agcy Instl",
      "weight": 0.41786468
    },
    {
      "symbol": "BRNH27",
      "name": "Brent Crude Future Jan 27",
      "weight": 0.1100292
    },
    {
      "symbol": "TBLL",
      "name": "Invesco Short Term Treasury ETF",
      "weight": 0.057764802
    },
    {
      "symbol": "WINZ26",
      "name": "Mini Ibovespa Future Dec 26",
      "weight": 0.0206866
    }
  ]
};

const EXAMPLE_VALUATION_REP_PROJECTION = {
  "original_to_effective": {
    "GLD": "GLD",
    "QQQ": "QQQ",
    "VTI": "VTI",
    "TLT": "TLT",
    "HYG": "HYG",
    "EEM": "EEM",
    "IWM": "IWM",
    "DBC": "DBC"
  },
  "effective_market_values": {
    "GLD": 35248.0,
    "QQQ": 131390.0,
    "VTI": 54028.5,
    "TLT": 9546.0,
    "HYG": 22989.0,
    "EEM": 23308.0,
    "IWM": 67262.5,
    "DBC": 15095.0
  },
  "members_by_effective": {
    "GLD": [
      "GLD"
    ],
    "QQQ": [
      "QQQ"
    ],
    "VTI": [
      "VTI"
    ],
    "TLT": [
      "TLT"
    ],
    "HYG": [
      "HYG"
    ],
    "EEM": [
      "EEM"
    ],
    "IWM": [
      "IWM"
    ],
    "DBC": [
      "DBC"
    ]
  }
};

// 组装最终估值示例结果：复用前序脚本的 input 与本文件的穿透数据。
const EXAMPLE_VALUATION_RESULT = {
  input: EXAMPLE_VALUATION_INPUT,
  representative_projection: EXAMPLE_VALUATION_REP_PROJECTION,
  fund_top_holdings: EXAMPLE_VALUATION_FUND_TOP_HOLDINGS,
};
