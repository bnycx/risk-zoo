// public/js/actor-policy.js
//
// 最小静态前端 Actor Capability Policy —— UI 与交互策略镜像，不是安全边界。
//
// 正式边界（不可突破）：
//   - 仅服务 UI 显隐与交互策略；Worker 的 Firebase 验签、可信 uid、capability、
//     quota 与 Oracle/persistence 仍是唯一安全授权边界，前端判断绝不构成授权。
//   - actorType() 唯一输入语义 = 全局 currentUser（auth-ui.js 声明）存在性：
//     存在 → authenticated；不存在 → guest。不读取 uid / Firebase token /
//     emailVerified / 本地存储 / DOM / 额度 / 网络 / 后端响应。
//   - entitlement（额度/配额）不在本 Policy：调用次数由服务端权威限制，
//     前端 quota-ui.js 仅作显示与倒计时用途。
//   - capability catalog 与后端 src/actor_policy.js 的正式 9 项同名同映射；
//     一致性由 test/frontend-actor-policy.test.mjs 行为契约锁定，任一侧变更须两侧同步。
//   - 无 class、无 event bus、无 registry DSL、无 service container；
//     纯同步、无副作用、冻结集合；Super User 未实现、未来 capability 不提前登记。
//
// 消费点：前端 Guest/Authenticated 主体判断分批迁移至本 Policy；迁移进度与消费点清单
// 以正式开发文档（docs/architecture.md / docs/identity-api-and-ai.md）为准，
// 本文件不维护易陈旧的数量式清单。前端消费点分批迁移；后端授权始终独立执行。

const ACTOR_POLICY_GUEST_CAPABILITIES = Object.freeze([
  'optimization.run',
  'current_valuation.run',
]);

const ACTOR_POLICY_AUTHENTICATED_CAPABILITIES = Object.freeze([
  'optimization.run',
  'ai_explain.run',
  'current_valuation.run',
  'preferences.read',
  'preferences.write',
  'portfolio.read',
  'nav.read',
  'nav.delete',
  'optimization_draft.export',
]);

const ACTOR_POLICY_BY_ACTOR = Object.freeze({
  guest: ACTOR_POLICY_GUEST_CAPABILITIES,
  authenticated: ACTOR_POLICY_AUTHENTICATED_CAPABILITIES,
});

const ActorPolicy = Object.freeze({
  // 唯一输入 = 全局 currentUser 存在性；emailVerified 不参与 capability
  // （其属身份生命周期层：待验证态的恢复门禁由 app-bootstrap.js / loadUserPortfolio 负责）。
  actorType() {
    return (typeof currentUser !== 'undefined' && currentUser) ? 'authenticated' : 'guest';
  },
  // 静态查表；未知 capability 默认 false（fail-closed）。
  can(capability) {
    const set = ACTOR_POLICY_BY_ACTOR[this.actorType()];
    return !!set && set.indexOf(capability) !== -1;
  },
});
