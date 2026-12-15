// public/js/frontier-settings-html.js — Frontier Settings 静态 HTML 函数（B15-2 物理拆分）。
//
// 职责：提供且仅提供三个 Settings 静态 HTML 函数（返回 HTML 字符串）：
//   LOCK_ICON / MV_SETTINGS_HTML / FACTOR_SETTINGS_HTML
//
// charts-frontier.js 通过页面同步 classic 脚本共享的 global lexical 环境裸引用这三个
// 顶层 const（本文件必须先于 charts-frontier.js 加载）。
//
// 本文件无加载期副作用：不访问 DOM、不访问网络、不访问 storage/Firebase、不注册 timer、
// 不定义 window 接口、不执行任何函数调用。三个函数每次调用时按当前语言生成文本。

const LOCK_ICON = () => '<span class="mv-lock" role="img" aria-label="' + RZLang.t('optimization.access.signInToEdit') + '" title="' + RZLang.t('optimization.access.signInToEdit') + '" data-i18n-aria="optimization.access.signInToEdit" data-i18n-title="optimization.access.signInToEdit">'
    + '<svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true" focusable="false">'
    + '<path fill="currentColor" d="M17 10h-1V7a4 4 0 0 0-8 0v3H7a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1zm-7-3a2 2 0 0 1 4 0v3h-4V7z"/>'
    + '</svg></span>';

const MV_SETTINGS_HTML = () => `
    <div class="opt-settings" id="mvSettingsCard">
      <div class="mv-settings-body">
        <div class="mv-collapse" id="mvOverrideBlock">
          <button type="button" class="mv-collapse-head mv-title-stack" id="mvOverrideToggle" aria-expanded="false" aria-controls="mvOverridePanel">
            <span class="mv-caret" aria-hidden="true">▶</span>
            ${LOCK_ICON()}
            <span class="mv-collapse-label" data-i18n="optimization.mvFold.overrideTitle">${RZLang.t('optimization.mvFold.overrideTitle')}</span>
          </button>
          <div class="mv-override-warn" id="mvOverrideWarn" hidden></div>
          <div class="mv-collapse-body" id="mvOverridePanel" hidden>
            <span class="mv-scope" data-i18n="optimization.mvFold.scope">${RZLang.t('optimization.mvFold.scope')}</span>
            <span class="mv-collapse-count" id="mvOverrideCount">${RZLang.t('optimization.override.summaryPrefix')}0${RZLang.t('optimization.override.summarySuffix')}</span>
            <div class="mv-override-list" id="mvOverrideList"></div>
          </div>
        </div>
        <div class="mv-collapse" id="mvDiagDisc">
          <button class="mv-collapse-head mv-title-stack" id="mvDiagToggle" type="button" aria-expanded="false" aria-controls="mvDiagContent" onclick="toggleMvDiag()">
            <span class="mv-caret" aria-hidden="true">▶</span>
            <span class="mv-lock" role="img" aria-label="${RZLang.t('optimization.access.signInToEdit')}" title="${RZLang.t('optimization.access.signInToEdit')}" data-i18n-aria="optimization.access.signInToEdit" data-i18n-title="optimization.access.signInToEdit"><svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true" focusable="false"><path fill="currentColor" d="M17 10h-1V7a4 4 0 0 0-8 0v3H7a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1zm-7-3a2 2 0 0 1 4 0v3h-4V7z"/></svg></span>
            <span class="mv-collapse-label" data-i18n="optimization.mvFold.diagTitle">${RZLang.t('optimization.mvFold.diagTitle')}</span>
          </button>
          <div class="mv-collapse-body mv-diag-body" id="mvDiagContent" hidden>
            <p class="opt-method-para"><strong>⚙️ ${RZLang.t('optimization.method.section.principle')}</strong>${RZLang.t('optimization.method.classicalMv.principlePrefix')}<b>${RZLang.t('optimization.method.classicalMv.maxSharpe')}</b>${RZLang.t('optimization.method.classicalMv.or')}<b>${RZLang.t('optimization.method.classicalMv.minVolatility')}</b>${RZLang.t('optimization.method.classicalMv.principleSuffix')}</p>
            <p class="opt-method-para"><strong>🔧 ${RZLang.t('optimization.method.section.parameters')}</strong>${RZLang.t('optimization.method.section.separator')}${RZLang.t('optimization.method.classicalMv.expectedReturnPrefix')}${RZLang.t('optimization.method.classicalMv.overrideScope')}<b>${RZLang.t('optimization.method.classicalMv.covariancePrefix')}</b>${RZLang.t('optimization.method.classicalMv.shrinkageSuffix')}${RZLang.t('optimization.method.classicalMv.maxWeightAndL2')}<b>l2_coef=0.01</b>${RZLang.t('optimization.method.classicalMv.riskFreePrefix')}<b>3%</b>${RZLang.t('optimization.method.classicalMv.riskFreeScope')}</p>
            <span class="mv-collapse-count" id="mvDiagSummary"></span>
            <div class="mv-diag-compare">
              <div class="mv-compare" id="mvResultCompare" hidden></div>
              <div class="mv-diagnostics" id="mvDiagnostics" hidden></div>
            </div>
          </div>
        </div>
        <div class="mv-factor-status" id="factorModelStatusBanner" hidden></div>
        <div class="mv-status" id="mvSaveStatus"></div>
      </div>
    </div>`;

const FACTOR_SETTINGS_HTML = () => `
    <h4 class="opt-settings-head optimization-section-heading">
      <span class="opt-settings-title" data-i18n="optimization.params.title">${RZLang.t('optimization.params.title')}</span>
      <span class="opt-settings-guest" data-i18n="optimization.constraint.guestNote">${RZLang.t('optimization.constraint.guestNote')}</span>
    </h4>
    <div class="opt-settings" id="factorSettingsCard">
      <div class="mv-settings-body">
        <!-- 三：因子构造（独立折叠，默认收起；展开内容与改前完全一致，仅标题上移为折叠头） -->
        <div class="mv-collapse" id="factorConstructFold">
          <button type="button" class="mv-collapse-head mv-title-stack" id="factorConstructToggle" aria-expanded="false" aria-controls="factorConstructPanel">
            <span class="mv-caret" aria-hidden="true">▶</span>
            ${LOCK_ICON()}
            <span class="mv-collapse-label" data-i18n="optimization.factorOverride.column.construction">${RZLang.t('optimization.factorOverride.column.construction')}</span>
          </button>
          <div class="mv-collapse-body" id="factorConstructPanel" hidden>
            <div class="mv-factor-constructs" id="factorConstructBlock">
              <ul class="mv-construct-grid">
                <li><b data-i18n="optimization.factorName.usMarket">${RZLang.t('optimization.factorName.usMarket')}</b>：VTI − BIL</li>
                <li><b data-i18n="optimization.factorName.chinaUs">${RZLang.t('optimization.factorName.chinaUs')}</b>：MCHI − VTI</li>
                <li><b data-i18n="optimization.factorName.hkChina">${RZLang.t('optimization.factorName.hkChina')}</b>：EWH − MCHI</li>
                <li><b data-i18n="optimization.factorName.valueGrowth">${RZLang.t('optimization.factorName.valueGrowth')}</b>：IWD − IWF</li>
                <li><b data-i18n="optimization.factorName.momentum">${RZLang.t('optimization.factorName.momentum')}</b>：MTUM − VTI</li>
                <li><b data-i18n="optimization.factorName.term">${RZLang.t('optimization.factorName.term')}</b>：TLT − BIL</li>
                <li><b data-i18n="optimization.factorName.creditProxy">${RZLang.t('optimization.factorName.creditProxy')}</b>：HYG − IEI</li>
                <li><b data-i18n="optimization.factorName.broadCommodities">${RZLang.t('optimization.factorName.broadCommodities')}</b>：DBC − BIL</li>
                <li><b data-i18n="optimization.factorName.gold">${RZLang.t('optimization.factorName.gold')}</b>：GLD − BIL</li>
              </ul>
              <p class="mv-construct-note" data-i18n="optimization.factor.constructNote1">${RZLang.t('optimization.factor.constructNote1')}</p>
              <p class="mv-construct-note"><b data-i18n="optimization.factorName.chinaUs">${RZLang.t('optimization.factorName.chinaUs')}</b>${RZLang.t('optimization.factor.constructNote2.uses')}MCHI${RZLang.t('optimization.factor.constructNote2.relativeTo')}VTI${RZLang.t('optimization.factor.constructNote2.representsPrefix')}<b data-i18n="optimization.factor.constructNote2.coverage">${RZLang.t('optimization.factor.constructNote2.coverage')}</b>${RZLang.t('optimization.factor.constructNote2.benchmarkAndExclusionPrefix')}<b data-i18n="optimization.factor.constructNote2.exclusion">${RZLang.t('optimization.factor.constructNote2.exclusion')}</b>${RZLang.t('optimization.factor.constructNote2.limitSuffix')}</p>
              <p class="mv-construct-note"><b data-i18n="optimization.factorName.hkChina">${RZLang.t('optimization.factorName.hkChina')}</b>${RZLang.t('optimization.factor.constructNote3.uses')}EWH${RZLang.t('optimization.factor.constructNote3.relativeTo')}MCHI${RZLang.t('optimization.factor.constructNote3.capturePrefix')}<b data-i18n="optimization.factor.constructNote3.exposure">${RZLang.t('optimization.factor.constructNote3.exposure')}</b>${RZLang.t('optimization.factor.constructNote3.sectorContext')}<b data-i18n="optimization.factor.constructNote3.coverageLimit">${RZLang.t('optimization.factor.constructNote3.coverageLimit')}</b>${RZLang.t('optimization.factor.constructNote3.attributionPrefix')}<span data-i18n="optimization.factorName.chinaUs">${RZLang.t('optimization.factorName.chinaUs')}</span>${RZLang.t('optimization.factor.constructNote3.attributionSuffix')}</p>
              <p class="mv-construct-note">${RZLang.t('optimization.factor.constructNote4.prefix')}<b data-i18n="optimization.factor.constructNote4.fixedUniverse">${RZLang.t('optimization.factor.constructNote4.fixedUniverse')}</b>${RZLang.t('optimization.factor.constructNote4.middle')}<b data-i18n="optimization.factor.constructNote4.nonAdaptive">${RZLang.t('optimization.factor.constructNote4.nonAdaptive')}</b>${RZLang.t('optimization.factor.constructNote4.suffix')}</p>
              <p class="mv-construct-note">${RZLang.t('optimization.factor.constructNote5.prefix')}IWD${RZLang.t('optimization.factor.constructNote5.between')}IWF${RZLang.t('optimization.factor.constructNote5.suffix')}</p>
              <p class="mv-construct-note" data-i18n="optimization.factor.constructNote6">${RZLang.t('optimization.factor.constructNote6')}</p>
            </div>
          </div>
        </div>
        <!-- 四：论文与代理说明（折叠，标题与入口在收益调整之前） -->
        <div class="mv-collapse" id="factorProxyHelp">
          <button type="button" class="mv-collapse-head mv-title-stack" id="factorProxyHelpToggle" aria-expanded="false" aria-controls="factorProxyHelpPanel">
            <span class="mv-caret" aria-hidden="true">▶</span>
            ${LOCK_ICON()}
            <span class="mv-collapse-label" data-i18n="optimization.factor.researchTitle">${RZLang.t('optimization.factor.researchTitle')}</span>
          </button>
          <div class="mv-collapse-body" id="factorProxyHelpPanel" hidden>
            <p class="mv-help-strong" data-i18n="optimization.factor.diffTitle">${RZLang.t('optimization.factor.diffTitle')}</p>
            <ul class="mv-help-list">
              <li data-i18n="optimization.factor.diffStandardHml">${RZLang.t('optimization.factor.diffStandardHml')}</li>
              <li>${RZLang.t('optimization.factor.diffCurrentPrefix')}VALUE${RZLang.t('optimization.factor.diffCodeLabelOpen')}<span data-i18n="optimization.factorName.valueGrowth">${RZLang.t('optimization.factorName.valueGrowth')}</span>${RZLang.t('optimization.factor.diffCodeLabelCloseColon')}IWD${RZLang.t('optimization.factor.diffValueBetween')}IWF${RZLang.t('optimization.factor.diffValueSuffix')}</li>
              <li data-i18n="optimization.factor.diffStandardMomentum">${RZLang.t('optimization.factor.diffStandardMomentum')}</li>
              <li>${RZLang.t('optimization.factor.diffCurrentPrefix')}MOMENTUM${RZLang.t('optimization.factor.diffCodeColon')}MTUM${RZLang.t('optimization.factor.diffMomentumBetween')}VTI${RZLang.t('optimization.factor.diffMomentumProxy')}<b data-i18n="optimization.factor.diffMomentumNegation">${RZLang.t('optimization.factor.diffMomentumNegation')}</b>${RZLang.t('optimization.factor.diffSentenceEnd')}</li>
              <li>${RZLang.t('optimization.factor.diffCreditStandardPrefix')}CREDIT_PROXY${RZLang.t('optimization.factor.diffCodeColon')}HYG${RZLang.t('optimization.factor.diffCreditBetween')}IEI${RZLang.currentLang() === 'zh' ? '，' : ', '}<b data-i18n="optimization.factor.diffCreditLimit">${RZLang.t('optimization.factor.diffCreditLimit')}</b>${RZLang.t('optimization.factor.diffCreditSuffix')}</li>
              <li>${RZLang.t('optimization.factor.diffCurrentPrefix')}CHINA_US${RZLang.t('optimization.factor.diffRegionCodeSeparator')}HK_CHINA${RZLang.t('optimization.factor.diffCodeColon')}${RZLang.t('optimization.factor.diffRegionBody')}</li>
            </ul>
            <p class="mv-help-strong" data-i18n="optimization.factor.advantageTitle">${RZLang.t('optimization.factor.advantageTitle')}</p>
            <ul class="mv-help-list">
              <li data-i18n="optimization.factor.advantageBody">${RZLang.t('optimization.factor.advantageBody')}</li>
            </ul>
            <p class="mv-help-strong" data-i18n="optimization.factor.limitTitle">${RZLang.t('optimization.factor.limitTitle')}</p>
            <ul class="mv-help-list">
              <li data-i18n="optimization.factor.limitBody">${RZLang.t('optimization.factor.limitBody')}</li>
            </ul>
            <p class="mv-help-warn" data-i18n="optimization.factor.proxyWarning">${RZLang.t('optimization.factor.proxyWarning')}</p>
            <!-- L2.15：数据口径与局限说明移入「研究口径说明」折叠 panel 内部（消除常驻可见副本）。
                 修复前该块为 factorProxyHelp 的兄弟节点、常驻显示于按钮下方，导致折叠收起时正文仍可见。 -->
            <div class="mv-data-note" id="factorDataNote">
              <p data-i18n="optimization.factor.dataNote1">${RZLang.t('optimization.factor.dataNote1')}</p>
              <p data-i18n="optimization.factor.dataNote2">${RZLang.t('optimization.factor.dataNote2')}</p>
              <p data-i18n="optimization.factor.dataNote3">${RZLang.t('optimization.factor.dataNote3')}</p>
              <p>${RZLang.t('optimization.factor.dataNote4.prefix')}<b data-i18n="optimization.factor.dataNote4.returnBasis">${RZLang.t('optimization.factor.dataNote4.returnBasis')}</b>${RZLang.t('optimization.factor.dataNote4.middle')}<b data-i18n="optimization.factor.dataNote4.noReturnCalculation">${RZLang.t('optimization.factor.dataNote4.noReturnCalculation')}</b>${RZLang.t('optimization.factor.dataNote4.noCurrencyFactor')}${RZLang.t('optimization.factor.dataNote4.currencyDivergence')}</p>
            </div>
            <p class="opt-method-para"><strong>⚙️ ${RZLang.t('optimization.method.section.principle')}</strong>${RZLang.t('optimization.method.factorMv.principlePrefix')}<b>TimeSeriesFactorModel</b>${RZLang.t('optimization.method.factorMv.modelSuffix')}<b>9</b>${RZLang.t('optimization.method.factorMv.factorCountSuffix')}<b>${RZLang.t('optimization.method.factorMv.assetOptimization')}</b>${RZLang.t('optimization.method.factorMv.principleSuffix')}</p>
            <p class="opt-method-para"><strong>🔧 ${RZLang.t('optimization.method.section.parameters')}</strong>${RZLang.t('optimization.method.factorMv.covariancePrefix')}Ledoit-Wolf${RZLang.t('optimization.method.factorMv.shrinkageAndMaxWeight')}${RZLang.t('optimization.method.factorMv.l2Prefix')}<b>l2_coef=0.01</b><b>${RZLang.t('optimization.method.factorMv.overrideScope')}</b>${RZLang.t('optimization.method.factorMv.outputSuffix')}</p>
          </div>
        </div>
        <!-- ⑤：因子预期收益调整（折叠，位于最后；摘要含调整数量 + 全局上限） -->
        <div class="mv-collapse" id="factorOverrideBlock">
          <button type="button" class="mv-collapse-head mv-title-stack" id="factorOverrideToggle" aria-expanded="false" aria-controls="factorOverridePanel">
            <span class="mv-caret" aria-hidden="true">▶</span>
            ${LOCK_ICON()}
            <span class="mv-collapse-label" data-i18n="optimization.factorOverride.foldTitle">${RZLang.t('optimization.factorOverride.foldTitle')}</span>
          </button>
          <div class="mv-collapse-body" id="factorOverridePanel" hidden>
            <span class="mv-scope" data-i18n="optimization.factorOverride.scope">${RZLang.t('optimization.factorOverride.scope')}</span>
            <span class="mv-collapse-count" id="factorOverrideCount">${RZLang.t('optimization.factorOverride.summaryPrefix')}0${RZLang.t('optimization.factorOverride.maxWeightPrefix')}—${RZLang.t('optimization.factorOverride.summarySuffix')}</span>
            <div class="mv-override-list" id="factorOverrideList"></div>
            <div class="mv-diag-status-row" id="factorDiagStatus"></div>
          </div>
        </div>
      </div>
    </div>`;
