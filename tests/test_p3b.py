"""test_p3b.py — P3-B 离线报告生成最小定向测试（静态检查，无浏览器依赖）。

file:// 真实渲染 / 双按钮切换 / 三模块同步已用 headless Chrome 实测；本测试固化
生成器层面的可回归断言：单文件自包含、无外部资源、双数据源内嵌、契约保留。
"""

import json
import pathlib
import re
import unittest

import build_report as br

ROOT = pathlib.Path(__file__).parent.parent   # tests/ → 仓库根（results.json/report.html 所在）


class BuildTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.results = json.loads((ROOT / "results.json").read_text(encoding="utf-8"))
        cls.html = (ROOT / "report.html").read_text(encoding="utf-8")

    def test_single_file_self_contained(self):
        self.assertGreater(len(self.html), 1_000_000)      # 内联了 D3 + 全部 JS/CSS
        self.assertGreaterEqual(self.html.count("<style>"), 5)
        self.assertGreaterEqual(self.html.count("<script>"), 70)
        self.assertIn("d3js.org v7", self.html)             # D3 本地内联

    def test_no_external_runtime_resources(self):
        ext = re.findall(r'(?:src|href)="(https?://[^"]+)"', self.html)
        # 仅允许 github 引流链接（点击才触发），不得有字体 / CDN / API
        for u in ext:
            self.assertTrue(u.startswith("https://github.com/"), u)
        self.assertNotIn("fonts.googleapis", self.html)
        self.assertNotIn("fonts.gstatic", self.html)
        self.assertNotIn('src="https://d3js.org', self.html)
        self.assertNotIn("vendor/firebase", self.html)

    def test_no_default_language_fetch_at_load(self):
        # i18n-core 前预置 rzLang，避免 file:// 下 fetch /api/default-language
        pos_i18n = self.html.find("var STORAGE_KEY = 'rzLang'")
        self.assertGreater(pos_i18n, 0)
        pre = self.html[:pos_i18n]
        self.assertIn("localStorage.setItem('rzLang','en')", pre)
        self.assertNotIn("localStorage.setItem('rzLang','zh')", pre)

    def test_cta_copy_bilingual(self):
        # 欢迎页两个按钮的新文案（EN ×2 = HTML fallback + en 语料；ZH ×1 = zh 语料）
        for en, zh in (("View My Portfolio Results", "查看我的组合结果"),
                       ("View Example Portfolio Results", "查看示例组合结果")):
            self.assertEqual(self.html.count(en), 2, en)
            self.assertEqual(self.html.count(zh), 1, zh)
        self.assertNotIn("Analyze My Portfolio<", self.html)
        self.assertNotIn("View Sample Portfolio<", self.html)

    def test_guest_boundary_advanced_hidden(self):
        # 离线 glue 隐藏登录专属的个股篮子编辑入口（保留只读个股敞口图）
        self.assertIn("basketMembersBlock", self.html)
        self.assertIn("b.style.display = 'none'", self.html)

    def test_user_results_embedded(self):
        # 用户数据以紧凑 JSON 内嵌（关键字 + 数值）；ticker 取自实际输入组合，不写死
        self.assertIn('"schema_version":"risk-zoo-oss-v1"', self.html)
        tickers = self.results["source"]["tickers"]
        self.assertTrue(tickers)
        for t in tickers:
            self.assertIn('"ticker":"%s"' % t, self.html)
        self.assertIn('"is_example":false', self.html)

    def test_example_results_available(self):
        # 网站游客示例由内联 example-* 脚本 + EXAMPLE_OPTIMIZE_RESULT 提供
        for token in ("EXAMPLE_OPTIMIZE_RESULT", "EXAMPLE_VALUATION_RESULT",
                      "EXAMPLE_RISK_RESULT"):
            self.assertIn(token, self.html)

    def test_dual_source_switch_glue(self):
        for token in ("RZRenderOffline", "RZExampleData", "lpCtaPrimary",
                      "lpCtaSample", "current_portfolio_analysis"):
            self.assertIn(token, self.html)
        # 切换用同一静态渲染链，不触发计算/API
        self.assertIn("calculatePortfolio(true, false", self.html)
        self.assertIn("prefillHoldings", self.html)

    def test_login_redirect(self):
        self.assertIn("risk-zoo.pages.dev", self.html)  # 登录入口引流正式网站

    def test_no_example_pollution_in_user_json(self):
        # 用户 results.json 本体不含示例专属标记；
        # 不按具体 ticker 判定（用户组合本身可能就是 GLD/QQQ/VTI 等）。
        raw = json.dumps(self.results, ensure_ascii=False)
        for bad in ("EXAMPLE_", "is_example\": true", "example-valuation"):
            self.assertNotIn(bad, raw)
        self.assertEqual(self.results["source"]["tickers"],
                         [h["ticker"] for h in self.results["valuation"]["input"]["holdings"]])

    def test_build_is_deterministic(self):
        # 同一输入重复生成字节一致（无时间戳/随机数）
        h2 = br.build(out=str(ROOT / "report_test_tmp.html"))
        self.assertTrue(h2[0].endswith("report_test_tmp.html"))
        text2 = pathlib.Path(h2[0]).read_text(encoding="utf-8")
        self.assertEqual(text2, self.html)
        pathlib.Path(h2[0]).unlink()

    def test_results_contract_intact(self):
        # 内嵌数据保持 P3-A 三模块结构
        self.assertIn("valuation", self.results)
        self.assertIn("risk", self.results)
        self.assertIn("optimize", self.results)
        self.assertIn("current_portfolio_analysis", self.results)
        self.assertEqual(self.results["source"]["is_example"], False)
        # n_merged 应与实际持仓数一致，不写死具体数量
        self.assertEqual(self.results["optimize"]["n_merged"],
                         len(self.results["source"]["tickers"]))


if __name__ == "__main__":
    unittest.main(verbosity=2)
