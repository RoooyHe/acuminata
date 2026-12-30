import type { Handle } from "./transport.ts";
export function registerAgent(handle: Handle, store, { gateway }, conversations, approvals) {
  // ── 能力网关：工具清单、授权、审计（ADR-0019）──────────────────────────────
  handle("gateway:tools", () => (gateway ? gateway.listTools() : []));
  handle("gateway:grants", (_, subject) => (gateway ? gateway.listGrants(subject) : []));
  handle("gateway:grant", (_, subject, capability, scope, ttlMs) => {
    if (!gateway) throw new Error("能力网关不可用");
    return gateway.grant({
      subject,
      capability,
      scope: scope || null,
      expiresAt: ttlMs ? Date.now() + ttlMs : null,
    });
  });
  handle("gateway:revoke", (_, grantId) => {
    if (!gateway) throw new Error("能力网关不可用");
    return gateway.revoke(grantId);
  });
  handle("gateway:audit", (_, limit) => (gateway ? gateway.listAudit(limit || 100) : []));

  handle("agent:pending", () => store.getPendingActions());
  handle("agent:approve", (_, ids) => approvals.approve(ids));
  handle("agent:dismiss", (_, ids) => approvals.dismiss(ids));
  handle("agent:profile", () => store.buildAgentProfile());
  handle("agent:analyze", (_, command) => conversations.analyze(command));
  handle("agent:auto-clean", () => conversations.autoClean());
}
