// public/js/i18n-core-messages.js
//
// Risk Zoo 前端 UI 文案域文件：应用外壳与语言偏好。
// 命名空间：app.*, lang.*, nav.*（顶部辅助导航入口文案）
// 经典脚本，不使用 ES modules / fetch / 异步加载。IIFE 隔离内部变量，
// 仅通过 Object.assign 就地注入唯一 window.RZI18nMessages.en / zh，不新增全局符号。
// 必须在 i18n-messages.js 之后、i18n-core.js 之前同步加载。
// English 为规范原文与最终 fallback；Chinese 仅前端显示覆盖；en/zh key 集合必须完全一致。
(function () {
  'use strict';

  var root = (typeof window !== 'undefined') ? window
           : (typeof globalThis !== 'undefined') ? globalThis : {};

  var EN = {
    'app.title': 'Risk Zoo · Portfolio Lab',
    'app.mainHeading': 'Portfolio Optimization Lab',
    'lang.saveFailed': 'Language preference not saved.',
    'lang.groupLabel': 'Language',
    'nav.userGuide': 'User Guide',
    'nav.feedback': 'Feedback',
  };

  var ZH = {
    'app.title': 'Risk Zoo · 投资组合实验室',
    'app.mainHeading': '投资组合优化实验室',
    'lang.saveFailed': '语言偏好未保存。',
    'lang.groupLabel': '语言',
    'nav.userGuide': '使用说明',
    'nav.feedback': '反馈',
  };

  Object.assign(root.RZI18nMessages.en, EN);
  Object.assign(root.RZI18nMessages.zh, ZH);
})();
