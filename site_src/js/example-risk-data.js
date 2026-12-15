// 静态示例数据（由真实响应固化；仅删除渲染链不读取的字段；保留字段值逐字不变）。
// 经典脚本顶层 const；由 app-bootstrap.js 组装为最终示例结果。无 fetch / 无业务逻辑。
const EXAMPLE_RISK_RESULT = {
  "status": "ok",
  "history_years": 10,
  "min_observations": 750,
  "required_vintage": "2026-10",
  "excluded_crypto": [],
  "vix": {
    "ticker": "^VIX",
    "members": [],
    "status": "ok",
    "sample_start": "2016-10-03",
    "as_of": "2026-10-30",
    "observations": 2535,
    "sample_status": "complete_10y",
    "metrics": {
      "daily_volatility": 0.08542417970422626,
      "annualized_volatility": 1.356066812694443,
      "typical_daily_move": 0.039245317567069615,
      "upward_quantile_95": 0.13960692389028556,
      "upward_quantile_99": 0.2762544574085496,
      "upper_tail_mean_95": 0.2410356319166285,
      "upper_tail_mean_99": 0.4530875544319454,
      "three_sigma_up_count": 33,
      "three_sigma_up_frequency": 0.01301775147928994,
      "best_daily_return": 1.1559792516603906,
      "maximum_drawup": 8.047045879141088,
      "skewness": 2.5966930704211575,
      "excess_kurtosis": 21.24605359754327
    }
  },
  "assets": [
    {
      "ticker": "GLD",
      "members": [
        "GLD"
      ],
      "status": "ok",
      "sample_start": "2016-10-03",
      "as_of": "2026-10-30",
      "observations": 2533,
      "sample_status": "complete_10y",
      "metrics": {
        "annualized_total_return": 0.10938819590321458,
        "annualized_sharpe_ratio": 0.7128553251697495,
        "daily_volatility": 0.010379448788644764,
        "annualized_volatility": 0.16476864144410797,
        "daily_downside_deviation": 0.007410355710427507,
        "annualized_downside_deviation": 0.11763575001791132,
        "typical_daily_move": 0.0052547940330739396,
        "historical_var_95": 0.016166464916677392,
        "historical_var_99": 0.0305574415876555,
        "cvar_95": 0.024686332924200523,
        "cvar_99": 0.041029522168974195,
        "three_sigma_down_count": 24,
        "three_sigma_down_frequency": 0.0094749309119621,
        "worst_daily_return": -0.10274245274560045,
        "maximum_drawdown": 0.2825569607618037,
        "maximum_drawdown_peak_date": "2026-01-29",
        "maximum_drawdown_trough_date": "2026-10-30",
        "maximum_drawdown_duration_days": 274,
        "skewness": -0.5999856484959734,
        "excess_kurtosis": 6.965971399236121
      }
    },
    {
      "ticker": "QQQ",
      "members": [
        "QQQ"
      ],
      "status": "ok",
      "sample_start": "2016-10-03",
      "as_of": "2026-10-30",
      "observations": 2533,
      "sample_status": "complete_10y",
      "metrics": {
        "annualized_total_return": 0.19966440204446823,
        "annualized_sharpe_ratio": 0.9201286722174703,
        "daily_volatility": 0.014212588644273752,
        "annualized_volatility": 0.22561785023525396,
        "daily_downside_deviation": 0.00998997275895267,
        "annualized_downside_deviation": 0.15858590114699142,
        "typical_daily_move": 0.006988722809857295,
        "historical_var_95": 0.022659847607004457,
        "historical_var_99": 0.03917611236361074,
        "cvar_95": 0.03373971117754785,
        "cvar_99": 0.052250722777738214,
        "three_sigma_down_count": 18,
        "three_sigma_down_frequency": 0.007106198183971575,
        "worst_daily_return": -0.1197878022772334,
        "maximum_drawdown": 0.35118722627234544,
        "maximum_drawdown_peak_date": "2021-12-27",
        "maximum_drawdown_trough_date": "2022-11-03",
        "maximum_drawdown_duration_days": 311,
        "skewness": -0.18192169831005883,
        "excess_kurtosis": 7.326739748784815
      }
    },
    {
      "ticker": "VTI",
      "members": [
        "VTI"
      ],
      "status": "ok",
      "sample_start": "2016-10-03",
      "as_of": "2026-10-30",
      "observations": 2533,
      "sample_status": "complete_10y",
      "metrics": {
        "annualized_total_return": 0.1457332598884622,
        "annualized_sharpe_ratio": 0.8369374423544071,
        "daily_volatility": 0.01150031133452302,
        "annualized_volatility": 0.18256178274579152,
        "daily_downside_deviation": 0.008171115790982909,
        "annualized_downside_deviation": 0.12971244190112166,
        "typical_daily_move": 0.005058304786828005,
        "historical_var_95": 0.017048969152006488,
        "historical_var_99": 0.03290391143339022,
        "cvar_95": 0.027737266547896985,
        "cvar_99": 0.048438439156992044,
        "three_sigma_down_count": 22,
        "three_sigma_down_frequency": 0.008685353335965259,
        "worst_daily_return": -0.11380847886601908,
        "maximum_drawdown": 0.3500027041121443,
        "maximum_drawdown_peak_date": "2020-02-19",
        "maximum_drawdown_trough_date": "2020-03-23",
        "maximum_drawdown_duration_days": 33,
        "skewness": -0.3454614453239567,
        "excess_kurtosis": 14.935078322270297
      }
    },
    {
      "ticker": "TLT",
      "members": [
        "TLT"
      ],
      "status": "ok",
      "sample_start": "2016-10-03",
      "as_of": "2026-10-30",
      "observations": 2533,
      "sample_status": "complete_10y",
      "metrics": {
        "annualized_total_return": -0.02229783387986961,
        "annualized_sharpe_ratio": -0.07841047816523693,
        "daily_volatility": 0.00932335052390158,
        "annualized_volatility": 0.14800360123276404,
        "daily_downside_deviation": 0.006599484672457463,
        "annualized_downside_deviation": 0.10476357134703003,
        "typical_daily_move": 0.005457040375655087,
        "historical_var_95": 0.01474183291986142,
        "historical_var_99": 0.023071432174223028,
        "cvar_95": 0.02045661716318507,
        "cvar_99": 0.03124899855410842,
        "three_sigma_down_count": 9,
        "three_sigma_down_frequency": 0.0035530990919857876,
        "worst_daily_return": -0.0666831869022384,
        "maximum_drawdown": 0.48351122240904676,
        "maximum_drawdown_peak_date": "2020-08-04",
        "maximum_drawdown_trough_date": "2023-10-19",
        "maximum_drawdown_duration_days": 1171,
        "skewness": 0.12138989593622118,
        "excess_kurtosis": 5.322059452185085
      }
    },
    {
      "ticker": "HYG",
      "members": [
        "HYG"
      ],
      "status": "ok",
      "sample_start": "2016-10-03",
      "as_of": "2026-10-30",
      "observations": 2533,
      "sample_status": "complete_10y",
      "metrics": {
        "annualized_total_return": 0.0422428565174513,
        "annualized_sharpe_ratio": 0.547812750678794,
        "daily_volatility": 0.00514085714232206,
        "annualized_volatility": 0.08160857714576614,
        "daily_downside_deviation": 0.003582088467864079,
        "annualized_downside_deviation": 0.05686389156120442,
        "typical_daily_move": 0.0018693942148444442,
        "historical_var_95": 0.006680294449142643,
        "historical_var_99": 0.013470505354872153,
        "cvar_95": 0.011905511836091802,
        "cvar_99": 0.02341294104334065,
        "three_sigma_down_count": 21,
        "three_sigma_down_frequency": 0.008290564547966837,
        "worst_daily_return": -0.054965909687950676,
        "maximum_drawdown": 0.22028633385260432,
        "maximum_drawdown_peak_date": "2020-02-20",
        "maximum_drawdown_trough_date": "2020-03-23",
        "maximum_drawdown_duration_days": 32,
        "skewness": 0.14033828796327646,
        "excess_kurtosis": 28.74034881602326
      }
    },
    {
      "ticker": "EEM",
      "members": [
        "EEM"
      ],
      "status": "ok",
      "sample_start": "2016-10-03",
      "as_of": "2026-10-30",
      "observations": 2533,
      "sample_status": "complete_10y",
      "metrics": {
        "annualized_total_return": 0.07220486771576828,
        "annualized_sharpe_ratio": 0.4393517102489021,
        "daily_volatility": 0.013123712557865274,
        "annualized_volatility": 0.20833247823604129,
        "daily_downside_deviation": 0.009420730299345611,
        "annualized_downside_deviation": 0.1495494572440774,
        "typical_daily_move": 0.006951652365924765,
        "historical_var_95": 0.01980506668794868,
        "historical_var_99": 0.034363056205808484,
        "cvar_95": 0.030187385005250585,
        "cvar_99": 0.050887544042712105,
        "three_sigma_down_count": 12,
        "three_sigma_down_frequency": 0.00473746545598105,
        "worst_daily_return": -0.12479264033041593,
        "maximum_drawdown": 0.3982233184573323,
        "maximum_drawdown_peak_date": "2021-02-17",
        "maximum_drawdown_trough_date": "2022-10-24",
        "maximum_drawdown_duration_days": 614,
        "skewness": -0.5207372038553919,
        "excess_kurtosis": 8.238923191592223
      }
    },
    {
      "ticker": "IWM",
      "members": [
        "IWM"
      ],
      "status": "ok",
      "sample_start": "2016-10-03",
      "as_of": "2026-10-30",
      "observations": 2533,
      "sample_status": "complete_10y",
      "metrics": {
        "annualized_total_return": 0.09788919983594901,
        "annualized_sharpe_ratio": 0.5223305652243705,
        "daily_volatility": 0.014456356006552202,
        "annualized_volatility": 0.22948753714531175,
        "daily_downside_deviation": 0.010263999068385229,
        "annualized_downside_deviation": 0.16293593395167574,
        "typical_daily_move": 0.007596864077564214,
        "historical_var_95": 0.02082595204575699,
        "historical_var_99": 0.03638838291494484,
        "cvar_95": 0.03299023218798079,
        "cvar_99": 0.05531054566862798,
        "three_sigma_down_count": 12,
        "three_sigma_down_frequency": 0.00473746545598105,
        "worst_daily_return": -0.13266924455214646,
        "maximum_drawdown": 0.4113328784882012,
        "maximum_drawdown_peak_date": "2018-08-31",
        "maximum_drawdown_trough_date": "2020-03-23",
        "maximum_drawdown_duration_days": 570,
        "skewness": -0.48355161070299857,
        "excess_kurtosis": 7.838387317346475
      }
    },
    {
      "ticker": "DBC",
      "members": [
        "DBC"
      ],
      "status": "ok",
      "sample_start": "2016-10-03",
      "as_of": "2026-10-30",
      "observations": 2533,
      "sample_status": "complete_10y",
      "metrics": {
        "annualized_total_return": 0.1008063714595906,
        "annualized_sharpe_ratio": 0.6265006114493116,
        "daily_volatility": 0.011277319611907219,
        "annualized_volatility": 0.17902189889098766,
        "daily_downside_deviation": 0.00818503180868202,
        "annualized_downside_deviation": 0.12993335183355498,
        "typical_daily_move": 0.006259826941208413,
        "historical_var_95": 0.017161213621165183,
        "historical_var_99": 0.03173082225186219,
        "cvar_95": 0.0269400814139456,
        "cvar_99": 0.044508875917382305,
        "three_sigma_down_count": 21,
        "three_sigma_down_frequency": 0.008290564547966837,
        "worst_daily_return": -0.07944429064906289,
        "maximum_drawdown": 0.4171105145276669,
        "maximum_drawdown_peak_date": "2018-10-03",
        "maximum_drawdown_trough_date": "2020-04-27",
        "maximum_drawdown_duration_days": 572,
        "skewness": -0.6502953344345123,
        "excess_kurtosis": 4.027549774822324
      }
    }
  ]
};
