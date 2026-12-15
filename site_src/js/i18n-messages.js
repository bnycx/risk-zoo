// public/js/i18n-messages.js
//
// Risk Zoo 前端 UI 文案运行时的唯一初始化空壳。经典脚本，不使用 ES modules。
// 职责：建立唯一的全局消息对象 window.RZI18nMessages = { en: {}, zh: {} }。
// 各 i18n-*-messages.js 域文件随后通过 Object.assign 就地注入 en / zh 字典。
// 本文件必须先于所有域文件、且先于 i18n-core.js 同步加载；不得 async / defer / fetch / 动态 import。
// English 为规范原文与最终 fallback；Chinese 仅前端显示覆盖。en/zh key 集合必须完全一致。
(function () {
  'use strict';

  var root = (typeof window !== 'undefined') ? window
           : (typeof globalThis !== 'undefined') ? globalThis : {};

  root.RZI18nMessages = { en: {}, zh: {} };
})();
