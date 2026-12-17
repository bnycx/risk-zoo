# 我的持仓组合

编辑下面的表格即可修改组合持仓：每行填一个证券代码（`ticker`）和股数（`shares`）。  
表格以外的文字（如本说明）会被自动忽略，你可以在这里自由添加备注。

| ticker | shares |
| ------ | ------ |
| GLD    | 100    |
| QQQ    | 500    |
| VTI    | 150    |
| TLT    | 120    |
| HYG    | 300    |
| EEM    | 400    |
| IWM    | 250    |
| DBC    | 500    |

> 说明：
>
> - `ticker` 支持美股（AAPL）、港股（0700.HK 或 700.HK）、A 股（600519）等代码，会自动规范化。
> - `shares` 必须为正数；重复 ticker 的股数会自动累加合并。
> - 编辑保存后运行 `python run_analysis.py` 生成 `results.json`，再运行 `python build_report.py` 生成 `report.html`。
