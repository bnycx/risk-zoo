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

# 离线版专属：点击「组合信息」Tab / 三个计算按钮时的只读提示。
# 不写入 site_src（与网站同源），只在生成 report.html 时注入到离线 glue 末尾。
# 样式类复用网站现有提示框（loginHintModal / guestQuotaModal 同款 modal 体系），
# 文案双语，按 RZLang.currentLang() 在点击当下取当前语言，不建第二套 i18n 字典。
OSS_HINT_COPY = {
    "info": {
        "en": {
            "title": "Read-only in the offline report",
            "body": ("This is the open-source offline edition from GitHub. Portfolio information "
                     "here is view-only and cannot be edited. To change your holdings, edit "
                     "portfolio.md locally and re-run the analysis, or sign in to the official "
                     "website to save your portfolio online."),
            "ok": "Got it",
            "go": "Open Website",
        },
        "zh": {
            "title": "离线报告中仅可查看",
            "body": ("当前使用的是 GitHub 开源离线版。组合信息在此仅可查看，无法修改。"
                     "如需调整持仓，请在本地编辑 portfolio.md 后重新运行程序；"
                     "或登录正式网站在线保存组合信息。"),
            "ok": "知道了",
            "go": "前往网站",
        },
    },
    "calc": {
        "en": {
            "title": "Calculation is unavailable offline",
            "body": ("This is the open-source offline edition from GitHub. Results here are "
                     "pre-computed and read-only; recalculation needs the website backend. "
                     "To run a new analysis, sign in to the official website."),
            "ok": "Got it",
            "go": "Open Website",
        },
        "zh": {
            "title": "离线版无法重新计算",
            "body": ("当前使用的是 GitHub 开源离线版，报告中的结果均为预先算好、仅供查看，"
                     "重新计算需要网站后端。如需重新分析，请登录正式网站操作。"),
            "ok": "知道了",
            "go": "前往网站",
        },
    },
}

# 提示框「前往网站」按钮的目标（与报告内登录入口引流地址一致）
OSS_HINT_SITE_URL = "https://risk-zoo.pages.dev/"


def _oss_hint_js():
    """生成离线版只读提示的注入脚本（组合信息 Tab + 三个计算按钮，独立于 i18n 字典）。"""
    import json as _json
    copy_json = _json.dumps(OSS_HINT_COPY, ensure_ascii=False)
    site_url_json = _json.dumps(OSS_HINT_SITE_URL)
    return """
  // ═══ 离线版专属：只读提示（组合信息 Tab / 计算按钮，与网站提示框同风格）═══
  (function () {
    var COPY = %s;
    var SITE = %s;
    var modal = null;
    function lang() {
      try { if (window.RZLang && typeof RZLang.currentLang === 'function')
        return RZLang.currentLang() === 'zh' ? 'zh' : 'en'; } catch (e) {}
      return 'en';
    }
    function ensureModal() {
      if (modal) return modal;
      modal = document.createElement('div');
      modal.id = 'ossReadonlyHint';
      modal.className = 'modal-overlay';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.innerHTML = '<div class="modal-box modal-box-sm" tabindex="-1">' +
        '<h2 id="ossHintTitle"></h2>' +
        '<p class="login-hint-text" id="ossHintText"></p>' +
        '<div class="btn-row">' +
          '<button class="btn-p" type="button" id="ossHintGo"></button>' +
          '<button class="btn-s" type="button" id="ossHintOk"></button>' +
        '</div>' +
        '</div>';
      document.body.appendChild(modal);
      var ok = document.getElementById('ossHintOk');
      var go = document.getElementById('ossHintGo');
      if (ok) ok.addEventListener('click', closeHint);
      if (go) go.addEventListener('click', function () {
        window.open(SITE, '_blank', 'noopener');
      });
      modal.addEventListener('click', function (e) { if (e.target === modal) closeHint(); });
      return modal;
    }
    function closeHint() { if (modal) modal.style.display = 'none'; }
    function showHint(kind) {
      var m = ensureModal();
      var group = COPY[kind] || COPY.info;
      var c = group[lang()] || group.en;
      var title = document.getElementById('ossHintTitle');
      var text = document.getElementById('ossHintText');
      var ok = document.getElementById('ossHintOk');
      var go = document.getElementById('ossHintGo');
      if (title) title.textContent = c.title;
      if (text) text.textContent = c.body;
      if (ok) ok.textContent = c.ok;
      if (go) go.textContent = c.go || 'Open Website';
      m.style.display = 'flex';
      var box = m.querySelector('.modal-box');
      if (box && typeof box.focus === 'function') box.focus();
    }
    function wire() {
      // 组合信息 Tab：点开即提示只读
      var tab = document.getElementById('tab-info');
      if (tab) tab.addEventListener('click', function () { showHint('info'); });
      // 三个计算按钮：capture 阶段拦截，先于 onclick 执行，阻止触发失败的后端请求
      var calcSelectors = ['.btn-calc-value', '#riskAnalysisUpdateBtn', '.btn-calc-optimize'];
      calcSelectors.forEach(function (sel) {
        document.querySelectorAll(sel).forEach(function (btn) {
          btn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopImmediatePropagation();
            showHint('calc');
          }, true);  // capture
        });
      });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
    else wire();
  })();
""" % (copy_json, site_url_json)


def _default_tab_js():
    """离线版专属：每次打开默认到「组合分析」，不恢复上次的 tab 会话状态。

    portfolio-tabs.js 在同源网站里会从 sessionStorage 读回上次点选的 tab；
    离线报告是只读快照，无需该记忆。此脚本注入在 glue 末尾（晚于 portfolio-tabs.js），
    直接锁定 DOM 状态（不写回 sessionStorage，避免被再次读回），并在加载后与
    DOMContentLoaded 后各执行一次，覆盖首屏渲染链路里任何一次 tab 改写。
    """
    return """
  // ═══ 离线版专属：默认打开「组合分析」，不恢复上次 tab ═══
  (function () {
    var IDS = ['info', 'analysis', 'risk', 'optimization', 'details'];
    function lock() {
      try {
        if (window.sessionStorage) {
          sessionStorage.removeItem('rzActivePortfolioTab');
          sessionStorage.removeItem('rzActiveTabAfterLanguageReload');
        }
      } catch (e) {}
      // 直接锁定 DOM，不调用 activatePortfolioTab（它会把状态写回 sessionStorage）。
      for (var i = 0; i < IDS.length; i++) {
        var btn = document.getElementById('tab-' + IDS[i]);
        var panel = document.getElementById('panel-' + IDS[i]);
        var active = (IDS[i] === 'analysis');
        if (btn) {
          btn.setAttribute('aria-selected', active ? 'true' : 'false');
          btn.tabIndex = active ? 0 : -1;
        }
        if (panel) {
          if (active) panel.removeAttribute('hidden');
          else panel.setAttribute('hidden', '');
        }
      }
    }
    lock();                                   // 注入即锁定
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', lock);   // 首屏链路跑完后再锁一次
    } else {
      setTimeout(lock, 0);                     // 已就绪：微任务后再锁一次
    }
  })();
"""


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
""" + _oss_hint_js() + _default_tab_js()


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
    # 离线版：主按钮「查看我的组合结果」应跳到组合分析（与次按钮一致），
    # 而非网站原生的持仓输入区（inputSection → 组合信息 Tab）。仅改 lpCtaPrimary 的 target。
    html = html.replace('id="lpCtaPrimary" data-lp-target="inputSection"',
                        'id="lpCtaPrimary" data-lp-target="panel-analysis"')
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
