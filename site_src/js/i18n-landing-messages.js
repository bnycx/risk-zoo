// public/js/i18n-landing-messages.js
//
// Risk Zoo 前端 UI 文案域文件：落地页。
// 命名空间：landing.*
// 经典脚本，不使用 ES modules / fetch / 异步加载。IIFE 隔离内部变量，
// 仅通过 Object.assign 就地注入唯一 window.RZI18nMessages.en / zh，不新增全局符号。
// 必须在 i18n-messages.js 之后、i18n-core.js 之前同步加载。
// English 为规范原文与最终 fallback；Chinese 仅前端显示覆盖；en/zh key 集合必须完全一致。
(function () {
  'use strict';

  var root = (typeof window !== 'undefined') ? window
           : (typeof globalThis !== 'undefined') ? globalThis : {};

  var EN = {
    'landing.hero.title.aria': 'Analyze portfolios. Understand risks. Compare strategies.',
    'landing.hero.title.analyze': 'Analyze',
    'landing.hero.title.portfolios': 'portfolios.',
    'landing.hero.title.understand': 'Understand',
    'landing.hero.title.risks': 'risks.',
    'landing.hero.title.compare': 'Compare',
    'landing.hero.title.strategies': 'strategies.',
    'landing.hero.eyebrow': 'Portfolio Analytics & Optimization',
    'landing.hero.lede': 'See how a portfolio is structured, which holdings show greater downside and tail risk, and how different optimization methods reshape the allocation.',
    'landing.hero.ctaPrimary': 'Analyze My Portfolio',
    'landing.hero.ctaSample': 'View Sample Portfolio',
    'landing.hero.allocationHint': 'What is asset allocation? View ',
    'landing.hero.allocationGuide': 'User Guide',
    'landing.hero.meta.analyticalViews': '3 Analytical Views',
    'landing.hero.meta.riskDimensions': '10 Risk Dimensions',
    'landing.hero.meta.optimizationStrategies': '5 Optimization Strategies',
    'landing.hero.meta.candidateAllocations': '7 Candidate Allocations',
    'landing.hero.meta.historyWindow': 'Up to 10 Years of History',
    'landing.hero.visual.aria': 'Illustrative portfolio risk-return space for a sample portfolio set: volatility on the horizontal axis and expected return on the vertical axis, both indicative only. The chart shows candidate portfolios, the efficient frontier, the inefficient boundary, the maximum Sharpe portfolio, and the current portfolio; it is a schematic illustration of the output shape, not a live market calculation.',
    'landing.hero.visualAria': 'Portfolio optimization visual',
    'landing.welcome.text': 'Welcome back. Go directly to the holdings input below, or expand the product overview.',
    'landing.welcome.expandShow': 'Show introduction',
    'landing.welcome.expandHide': 'Hide introduction',
    'landing.welcome.cta': 'Enter my holdings',
    'landing.card.portfolioAnalysis.title': 'Portfolio Analysis',
    'landing.card.portfolioAnalysis.body': 'Review portfolio value, asset weights, and distribution across holdings, listing markets, sectors, and look-through exposures.',
    'landing.card.riskAnalysis.title': 'Risk Analysis',
    'landing.card.riskAnalysis.body': 'Compare volatility, downside deviation, VaR, CVaR, and historical drawdowns across individual assets.',
    'landing.card.portfolioOptimization.title': 'Portfolio Optimization',
    'landing.card.portfolioOptimization.body': 'Compare five optimization strategies and seven candidate allocations by expected return and model risk.',
    'landing.steps.title': 'Get started in three steps',
    'landing.steps.s1.title': 'Enter Holdings',
    'landing.steps.s1.body': 'Enter tickers, shares, virtual holdings, and representative-asset links.',
    'landing.steps.s2.title': 'Run the Analysis',
    'landing.steps.s2.body': 'Review portfolio value, asset-level risk, and candidate allocations.',
    'landing.steps.s3.title': 'Compare Results',
    'landing.steps.s3.body': 'Compare asset distribution, risk measures, and optimization strategies.',
    'landing.chart.maxSharpe': 'Classical Mean-Variance: Maximum Sharpe Ratio',
    'landing.chart.maxSharpeLine1': 'Classical Mean-Variance:',
    'landing.chart.maxSharpeLine2': 'Maximum Sharpe Ratio',
    'landing.chart.minVol': 'Classical Mean-Variance: Minimum Volatility',
    'landing.chart.current': 'Current portfolio',
    'landing.chart.axisVolatility': 'Volatility',
    'landing.chart.axisReturn': 'Expected Return',
    'landing.footer.note': 'For reference only',
  };

  var ZH = {
    'landing.hero.title.aria': '分析投资组合，理解各类风险，比较配置策略',
    'landing.hero.title.analyze': '分析',
    'landing.hero.title.portfolios': '投资组合，',
    'landing.hero.title.understand': '理解',
    'landing.hero.title.risks': '各类风险，',
    'landing.hero.title.compare': '比较',
    'landing.hero.title.strategies': '配置策略',
    'landing.hero.eyebrow': '投资组合分析与优化',
    'landing.hero.lede': '了解组合如何构成、哪些持仓表现出更高的下行与尾部风险，以及不同优化方法如何改变资产配置。',
    'landing.hero.ctaPrimary': '分析我的组合',
    'landing.hero.ctaSample': '查看示例组合',
    'landing.hero.allocationHint': '什么是资产配置？查看',
    'landing.hero.allocationGuide': '使用说明',
    'landing.hero.meta.analyticalViews': '3个分析视角',
    'landing.hero.meta.riskDimensions': '10项风险维度',
    'landing.hero.meta.optimizationStrategies': '5类优化策略',
    'landing.hero.meta.candidateAllocations': '7组候选配置',
    'landing.hero.meta.historyWindow': '最长10年历史数据',
    'landing.hero.visual.aria': '组合风险收益空间示意图：横轴为波动率、纵轴为预期收益率，两者均为示意表达。图中包含候选组合散点、有效前沿、低效边界、最大夏普组合与当前组合，仅用于说明输出形态，不是实时市场计算结果。',
    'landing.hero.visualAria': '组合优化视觉图',
    'landing.welcome.text': '欢迎回来。可以直接进入下方输入区，或展开产品介绍。',
    'landing.welcome.expandShow': '展开介绍',
    'landing.welcome.expandHide': '收起介绍',
    'landing.welcome.cta': '开始配置组合',
    'landing.card.portfolioAnalysis.title': '组合分析',
    'landing.card.portfolioAnalysis.body': '查看组合市值、资产权重，以及按持仓、上市市场、行业和穿透标的呈现的资产分布。',
    'landing.card.riskAnalysis.title': '风险分析',
    'landing.card.riskAnalysis.body': '比较各项资产的波动率、下行波动率、VaR、CVaR和历史回撤。',
    'landing.card.portfolioOptimization.title': '组合优化',
    'landing.card.portfolioOptimization.body': '从预期收益与模型风险两个维度，比较五类优化策略生成的七组候选配置。',
    'landing.steps.title': '三步完成',
    'landing.steps.s1.title': '输入持仓',
    'landing.steps.s1.body': '输入证券代码、股数、虚拟持仓和代理关系。',
    'landing.steps.s2.title': '运行分析',
    'landing.steps.s2.body': '查看组合市值、单项资产风险和候选配置。',
    'landing.steps.s3.title': '比较结果',
    'landing.steps.s3.body': '比较资产分布、风险指标和优化策略。',
    'landing.chart.maxSharpe': '经典 MV 最大夏普',
    'landing.chart.maxSharpeLine1': '经典 MV',
    'landing.chart.maxSharpeLine2': '最大夏普',
    'landing.chart.minVol': '经典 MV 最小波动',
    'landing.chart.current': '当前组合',
    'landing.chart.axisVolatility': '波动率',
    'landing.chart.axisReturn': '预期收益率',
    'landing.footer.note': '仅供参考',
  };

  Object.assign(root.RZI18nMessages.en, EN);
  Object.assign(root.RZI18nMessages.zh, ZH);
})();
