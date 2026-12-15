"""build_report.py — P3-B 离线报告生成器。

把网站游客页（site_src/）内联为单文件 report.html：
  - 内联 5 个 CSS + 全部游客 JS（保持 index.html 脚本顺序）+ 本地 D3；
  - 移除 Firebase / config.js / Google Fonts（离线不依赖，字体降级系统字体）；
  - 内嵌用户 results.json 与网站游客示例（EXAMPLE_* 已在示例脚本内联）；
  - 离线 glue 覆盖 renderLandingExample，双按钮在「用户结果 / 示例结果」间切换，
    切换时同步预填输入表 + 用同一静态渲染链重渲染三模块（不触发任何计算/API）。

生成物 report.html 与 results.json 均为运行产物，不提交 Git。
"""

import json
import pathlib
import re

ROOT = pathlib.Path(__file__).parent
SRC = ROOT / "site_src"
RESULTS = ROOT / "results.json"
OUT = ROOT / "report.html"

# 这些脚本在离线环境中移除（Firebase SDK / 网站配置 / 额度与用户专属）
DROP_SCRIPTS = {
    "vendor/firebase/firebase-app-compat.js",
    "vendor/firebase/firebase-auth-compat.js",
    "config.js",
}
CDN_D3 = "https://d3js.org/d3.v7.min.js"
LOCAL_D3 = "vendor/d3/d3.v7.min.js"

# P3-B 收尾：欢迎页两个按钮文案覆盖（键不变，仍走 i18n 机制；仅改语料值）
CTA_COPY = {
    "landing.hero.ctaPrimary": ("View My Portfolio Results", "查看我的组合结果"),
    "landing.hero.ctaSample": ("View Example Portfolio Results", "查看示例组合结果"),
}


def _read(rel):
    p = SRC / rel
    if not p.exists():
        raise FileNotFoundError(f"缺失前端资源: {p}")
    return p.read_text(encoding="utf-8")


def _inline_css(html):
    def repl(m):
        href = m.group(1)
        if href.startswith("http"):
            return ""  # Google Fonts：离线降级系统字体
        return "<style>\n" + _read(href) + "\n</style>"
    html = re.sub(r'<link rel="stylesheet" href="([^"]+)">', repl, html)
    # 移除 Google Fonts 的 preconnect / 带 crossorigin 的 stylesheet link（file:// 下不应有外部请求）
    html = re.sub(r'<link[^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>', '', html)
    return html


def _override_cta_copy(js_text):
    """覆盖欢迎按钮的双语文案（按 key+出现顺序：第1次=en，第2次=zh）。

    只改语料字符串值，不改 key、不改 i18n 机制、不改按钮 data-i18n 绑定。
    """
    seen = {k: 0 for k in CTA_COPY}
    out = []
    for line in js_text.splitlines(keepends=True):
        replaced = False
        for key, (en, zh) in CTA_COPY.items():
            if ("'%s'" % key) in line:
                seen[key] += 1
                value = en if seen[key] == 1 else zh
                line = re.sub(r"(: ')[^']*(')", lambda m: m.group(1) + value + m.group(2),
                              line, count=1)
                replaced = True
                break
        out.append(line)
    for key, n in seen.items():
        if n != 2:
            raise ValueError(f"语料覆盖失败：{key} 匹配 {n} 次（期望 en+zh 各 1 次）")
    return "".join(out)


def _inline_scripts(html, glue_js):
    """按出现顺序把 <script src> 内联；D3 用本地副本，DROP 列表移除，其余内联。
    在 app-bootstrap.js 之后插入离线 glue。"""
    out = []
    pos = 0
    pattern = re.compile(r'<script src="([^"]+)"></script>')
    for m in pattern.finditer(html):
        out.append(html[pos:m.start()])
        src = m.group(1)
        if src in DROP_SCRIPTS:
            pass  # 离线移除
        elif src == CDN_D3:
            out.append("<script>\n" + _read(LOCAL_D3) + "\n</script>")
        else:
            # 预置语言选择：i18n-core 初始化即在无浏览器选择时 fetch /api/default-language；
            # 离线先写 localStorage.rzLang='en'（默认英文），走 browserPreference 分支杜绝
            # file:// 外部请求；保留用户已切换的选择（原生切换记忆不变）。
            if src.endswith("i18n-core.js"):
                out.append("<script>try{if(!localStorage.getItem('rzLang'))"
                           "localStorage.setItem('rzLang','en');}catch(e){}</script>")
            content = _read(src)
            if src.endswith("i18n-landing-messages.js"):
                content = _override_cta_copy(content)
            out.append("<script>\n" + content + "\n</script>")
            if src.endswith("app-bootstrap.js"):
                out.append("<script>\n" + glue_js + "\n</script>")
        pos = m.end()
    out.append(html[pos:])
    return "".join(out)


def _glue(user_json, example_json):
    return f"""// ═══ P3-B 离线 glue（内嵌双数据源，不触发任何计算/API）═══
(function () {{
  var MY = {user_json};
  var EX = {example_json};
  function clone(o) {{ return JSON.parse(JSON.stringify(o)); }}

  function holdingsOf(data) {{
    var hs = [];
    var input = data && (data.input || (data.valuation && data.valuation.input));
    if (input && input.holdings) {{
      input.holdings.forEach(function (h) {{
        if (h && h.ticker && !(h.dropped)) hs.push({{ ticker: h.ticker, shares: h.shares }});
      }});
    }}
    if (!hs.length && data && data.optimize && data.optimize.tickers) {{
      data.optimize.tickers.forEach(function (t) {{ hs.push({{ ticker: t, shares: 1 }}); }});
    }}
    return hs;
  }}

  function optimizeOf(data) {{
    var o = clone(data.optimize || data);
    // Current Portfolio marker：网站从 optimize 顶层 current_portfolio_analysis 读
    var cpa = data.current_portfolio_analysis;
    if (cpa !== undefined && cpa !== null) o.current_portfolio_analysis = cpa;
    return o;
  }}

  function analysisOf(data) {{
    return {{ valuation: data.valuation || null, risk: data.risk || null }};
  }}

  // 用既有静态渲染链渲染一份结果（无 fetch / 无计算 / 无 auth）
  window.RZRenderOffline = function renderOffline(data) {{
    if (!data) return;
    if (typeof prefillHoldings === 'function') prefillHoldings(holdingsOf(data));
    else if (typeof initTable === 'function') initTable();
    if (typeof calculatePortfolio === 'function') {{
      calculatePortfolio(true, false, optimizeOf(data), analysisOf(data));
    }}
  }};

  // 覆盖首屏渲染：离线直接进入 anonymous 后渲染用户结果
  window.renderLandingExample = function () {{
    if (window.hasRenderedLanding) return;
    if (typeof _authState !== 'undefined' && _authState !== 'anonymous') return;
    window.RZRenderOffline(MY);
    window.hasRenderedLanding = true;
  }};

  function exampleData() {{
    // 网站游客示例（EXAMPLE_* 已由内联脚本定义）；组装为与用户结果同形
    var o = (typeof EXAMPLE_OPTIMIZE_RESULT !== 'undefined') ? EXAMPLE_OPTIMIZE_RESULT : null;
    var v = (typeof EXAMPLE_VALUATION_RESULT !== 'undefined') ? EXAMPLE_VALUATION_RESULT : null;
    var r = (typeof EXAMPLE_RISK_RESULT !== 'undefined') ? EXAMPLE_RISK_RESULT : null;
    return o && v && r ? {{ optimize: o, valuation: v, risk: r,
                            current_portfolio_analysis: null }} : null;
  }}
  window.RZExampleData = exampleData;

  // 离线游客边界：个股篮子成员编辑块是登录用户专属，离线报告无篮子能力，
  // 直接隐藏整个编辑入口（不动 Treemap 个股敞口图，那里是只读展示结果）。
  function hideGuestAdvanced() {{
    var b = document.getElementById('basketMembersBlock');
    if (b) {{ b.style.display = 'none'; b.setAttribute('hidden',''); }}
  }}

  // 双按钮：只切换展示，不触发计算/API/滚动以外的行为
  function wireSwitch() {{
    hideGuestAdvanced();
    var my = document.getElementById('lpCtaPrimary');
    var ex = document.getElementById('lpCtaSample');
    if (my) my.addEventListener('click', function () {{ window.RZRenderOffline(MY); }});
    if (ex) ex.addEventListener('click', function () {{
      var ed = exampleData();
      if (ed) window.RZRenderOffline(ed);
    }});
    // 登录/注册入口 → 引流正式网站（不弹本地 modal）
    document.querySelectorAll('[data-auth-action], .nav-login-btn, #loginBtn, #signupBtn').forEach(function (b) {{
      b.addEventListener('click', function (e) {{
        e.preventDefault(); e.stopPropagation();
        window.open('https://risk-zoo.pages.dev/', '_blank', 'noopener');
      }}, true);
    }});
  }}
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireSwitch);
  else wireSwitch();
}})();
"""


def build(results_path=RESULTS, out=OUT):
    results = json.loads(pathlib.Path(results_path).read_text(encoding="utf-8"))
    user_json = json.dumps(results, ensure_ascii=False, separators=(",", ":"))
    # 示例不重复序列化：glue 直接引用内联脚本已有的 EXAMPLE_* 顶层常量
    example_json = "null"

    html = _read("index.html")
    # 按钮 HTML 默认文本（i18n 应用前的首屏 fallback）同步为新英文文案
    html = html.replace('data-i18n="landing.hero.ctaPrimary">Analyze My Portfolio<',
                        'data-i18n="landing.hero.ctaPrimary">View My Portfolio Results<')
    html = html.replace('data-i18n="landing.hero.ctaSample">View Sample Portfolio<',
                        'data-i18n="landing.hero.ctaSample">View Example Portfolio Results<')
    html = _inline_css(html)
    html = _inline_scripts(html, _glue(user_json, example_json))

    # 防止 file:// 下的默认语言 fetch：i18n-core 已对无 fetch 能力/失败做回退，
    # 这里仅移除 favicon 绝对路径引用（file:// 下 404 不影响展示）。
    html = html.replace('<link rel="icon" type="image/svg+xml" href="/favicon.svg">', '')

    pathlib.Path(out).write_text(html, encoding="utf-8")
    return out, len(html)


if __name__ == "__main__":
    path, size = build()
    print(f"written: {path} ({size} bytes)")
