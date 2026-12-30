import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
/** Agent 拦下的待审批动作（写库、评分这类）。批准 / 拒绝后由广播作废。 */
export function useAgentPending() {
  return useQuery({ queryKey: ["agent", "pending"], queryFn: () => api.agentGetPending() });
}

/** 能力网关（ADR-0019）：工具清单、当前授权、审计尾部。 */
export function useGatewayTools() {
  return useQuery({ queryKey: ["gateway", "tools"], queryFn: () => api.getGatewayTools() });
}

export function useGatewayGrants() {
  return useQuery({ queryKey: ["gateway", "grants"], queryFn: () => api.getGatewayGrants() });
}

export function useGatewayAudit() {
  return useQuery({ queryKey: ["gateway", "audit"], queryFn: () => api.getGatewayAudit(20) });
}
