// Capability Gateway：Agent 与插件调用内核能力的**唯一入口**（docs/adr/0017、ADR-0019）。
//
// 三件事在这里做，别处都不做：
//   1. 工具注册：工具名 → 能力名（`browser.tabs.open` 这类命名空间）+ 参数 schema + 执行体。
//   2. 权限检查：调用方（agent / 插件）有没有这项能力、范围对不对、授权过没过期。
//      「能不能执行」与「能读哪些数据」是两个维度：范围写在授权里（标签页 / 域名 / 全部）。
//   3. 审计：每次调用都留一条（谁、什么能力、参数、结果），被拒的也留。
//
// 没有授权就是拒绝——默认 L0（无数据、无能力），不是「先给后收」。

import { createHash } from "node:crypto";
import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLog, permissions } from "../../database/schema.ts";

/** 调用方：目前只有 agent；插件接入后是 `plugin:<id>`。 */
export type Subject = string;

export interface GatewayTool {
  name: string;
  /** 能力命名空间，权限按它授权（不是按工具名）。 */
  capability: string;
  description: string;
  /** 需要的范围：不给就是「不限」，由授权里的 scope 再收窄。 */
  scopeOf?: (args: any) => string | null;
  schema: z.ZodTypeAny;
  handler: (args: any, ctx: any) => any;
  /** 高风险：即使有授权也要调用方自己走审批（agent 的 pending actions 已经做了）。 */
  sensitive?: boolean;
}

export interface Grant {
  id: string;
  subject: string;
  capability: string;
  scope: string | null;
  grantedAt: number;
  expiresAt: number | null;
}

export class PermissionDenied extends Error {
  code = "FORBIDDEN";
  constructor(message: string) {
    super(message);
    this.name = "PermissionDenied";
  }
}

export function createGateway(db: any, { now = () => Date.now(), uuid }: any = {}) {
  const tools = new Map<string, GatewayTool>();
  const id = uuid || (() => `${now()}-${Math.random().toString(36).slice(2, 10)}`);

  function register(tool: GatewayTool) {
    if (tools.has(tool.name)) throw new Error(`工具重复注册：${tool.name}`);
    tools.set(tool.name, tool);
  }

  /** 注销一个工具（插件包被删掉或重新加载时用）。 */
  function unregister(name: string) {
    return tools.delete(name);
  }

  function listTools() {
    return Array.from(tools.values()).map((t) => ({
      name: t.name,
      capability: t.capability,
      description: t.description,
      sensitive: !!t.sensitive,
      schema: zodToJsonSchema(t.schema),
    }));
  }

  /** 授权：单次 / 会话 / 持久由 expiresAt 决定（null = 持久）。 */
  function grant({ subject, capability, scope = null, expiresAt = null }: any): Grant {
    const row = {
      id: id(),
      subject,
      capability,
      scope,
      grantedAt: now(),
      expiresAt,
    };
    db.write(db.orm.insert(permissions).values(row));
    return row;
  }

  function revoke(grantId: string) {
    db.write(db.orm.delete(permissions).where(eq(permissions.id, grantId)));
    return true;
  }

  function listGrants(subject?: string) {
    const rows = db.orm
      .select()
      .from(permissions)
      .where(subject ? eq(permissions.subject, subject) : undefined)
      .orderBy(desc(permissions.grantedAt))
      .all();
    return rows.filter((g: Grant) => !g.expiresAt || g.expiresAt > now());
  }

  /** 找到一条覆盖这次调用的授权：能力相同、范围更宽或相同、没过期。 */
  function findGrant(subject: Subject, capability: string, scope: string | null) {
    const rows = db.orm
      .select()
      .from(permissions)
      .where(
        and(
          eq(permissions.subject, subject),
          eq(permissions.capability, capability),
          or(isNull(permissions.expiresAt), gt(permissions.expiresAt, now())),
        ),
      )
      .all();
    // 范围：授权里的 scope 为空 = 不限；否则必须与这次调用的范围相等。
    return rows.find((g: Grant) => g.scope === null || g.scope === scope) || null;
  }

  function audit(entry: any) {
    db.write(db.orm.insert(auditLog).values({ id: id(), timestamp: now(), ...entry }));
  }

  function invoke(subject: Subject, toolName: string, rawArgs: any, ctx: any = {}) {
    const tool = tools.get(toolName);
    if (!tool) {
      audit({
        subject,
        capability: "?",
        tool: toolName,
        args: JSON.stringify(rawArgs ?? {}),
        outcome: "unknown-tool",
      });
      return { error: `没有这个工具：${toolName}` };
    }
    const scope = tool.scopeOf ? tool.scopeOf(rawArgs ?? {}) : null;
    const grantRow = findGrant(subject, tool.capability, scope);
    if (!grantRow) {
      audit({
        subject,
        capability: tool.capability,
        tool: toolName,
        args: JSON.stringify(rawArgs ?? {}),
        outcome: "denied",
      });
      throw new PermissionDenied(
        `没有授权：${subject} 不能用 ${tool.capability}${scope ? `（范围 ${scope}）` : ""}`,
      );
    }
    const parsed = tool.schema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      audit({
        subject,
        capability: tool.capability,
        tool: toolName,
        args: JSON.stringify(rawArgs ?? {}),
        outcome: "invalid-args",
      });
      return {
        error: `参数不合法：${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("；")}`,
      };
    }
    const base = {
      subject,
      capability: tool.capability,
      tool: toolName,
      args: JSON.stringify(parsed.data),
    };
    // 成功审计带上结果指纹：事后能回答「Agent 当时读到的是哪一版页面」。
    const ok = (value: any) => ({ ...base, outcome: "ok", ...fingerprint(value) });
    const failed = (e: any) => ({ ...base, outcome: `error: ${e?.message || e}` });
    try {
      const result = tool.handler(parsed.data, ctx);
      // 异步执行体（读页面正文这类）：审计等它落定再写，失败也留痕。
      if (result && typeof result.then === "function") {
        return result.then(
          (value: any) => {
            audit(ok(value));
            return value;
          },
          (e: any) => {
            audit(failed(e));
            throw e;
          },
        );
      }
      audit(ok(result));
      return result;
    } catch (e: any) {
      audit(failed(e));
      throw e;
    }
  }

  function listAudit(limit = 100) {
    return db.orm.select().from(auditLog).orderBy(desc(auditLog.timestamp)).limit(limit).all();
  }

  return { register, unregister, listTools, grant, revoke, listGrants, invoke, listAudit };
}

/**
 * 结果指纹：只存哈希与字节数，不存内容——页面正文是用户的隐私数据，
 * 审计要能比对「读到的哪一版」，不需要把正文再存一份。
 */
function fingerprint(value: any) {
  const text = JSON.stringify(value) ?? "null";
  return {
    resultHash: createHash("sha256").update(text).digest("hex"),
    resultBytes: Buffer.byteLength(text),
  };
}

/** zod → 工具描述里那份 JSON Schema（给模型看的）。zod 4 自带转换，直接用。 */
function zodToJsonSchema(schema: z.ZodTypeAny): any {
  const { $schema, ...rest } = z.toJSONSchema(schema) as any;
  return rest;
}
