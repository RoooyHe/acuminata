// 脚本包（`.ata` version 2）的工具注册：包里声明的每个工具变成网关上的一项能力（ADR-0023）。
//
// 两道闸门，各管一件事：
//   · Agent 调插件工具      → 能力 `plugin.<id>.<tool>`，调用方 `agent`
//   · 插件脚本调内核能力    → 既有的浏览器能力（`browser.pages.content.read` 等），调用方 `plugin:<id>`
// 两边都要有授权，都留审计。脚本本身跑在沙箱里（src/main/plugins/sandbox.js），这里只管接线。

import { z } from "zod";
import { pluginIdFor } from "../../modules/adapters/capabilities.ts";

export interface Sandbox {
  /** 跑插件脚本里的一个工具。沙箱负责隔离、超时与把脚本里的 api.invoke 转回网关。 */
  call(id: string, pkg: any, tool: string, args: any): Promise<any>;
}

/** 给模型看的函数名：OpenAI 只收 [a-zA-Z0-9_-]，所以插件 id 与工具名都拼进来。 */
export function toolNameFor(id: string, tool: string) {
  return `plugin_${id}_${tool}`;
}

export function capabilityFor(id: string, tool: string) {
  return `plugin.${id}.${tool}`;
}

/**
 * 插件工具的 inputSchema（JSON Schema）→ zod。只认模型真会用到的那一小块：
 * object + properties 的基本类型 + required。认不出的结构当 `unknown` 放行，
 * 深层校验留给脚本自己。
 */
export function jsonSchemaToZod(schema: any): z.ZodTypeAny {
  if (!schema || typeof schema !== "object" || schema.type !== "object") {
    return z.record(z.string(), z.unknown());
  }
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [key, spec] of Object.entries<any>(schema.properties || {})) {
    let field: z.ZodTypeAny;
    switch (spec && spec.type) {
      case "string":
        field = z.string();
        break;
      case "number":
        field = z.number();
        break;
      case "integer":
        field = z.number().int();
        break;
      case "boolean":
        field = z.boolean();
        break;
      case "array":
        field = z.array(z.unknown());
        break;
      case "object":
        field = z.record(z.string(), z.unknown());
        break;
      default:
        field = z.unknown();
    }
    shape[key] = (schema.required || []).includes(key) ? field : field.optional();
  }
  return z.object(shape).passthrough();
}

/**
 * 让网关上注册的工具与当前这批包一致：先注销上一批的插件工具，再按包重新注册。
 * 数据包（version 1，没有 script）不产生任何工具。
 */
export function createPluginRuntime(gateway: any, sandbox: Sandbox) {
  const registered = new Set<string>();

  function sync(packages: any[]) {
    for (const name of registered) gateway.unregister(name);
    registered.clear();
    for (const pkg of packages || []) {
      if (!pkg || !pkg.script) continue;
      const id = pluginIdFor(pkg);
      for (const tool of pkg.tools || []) {
        const name = toolNameFor(id, tool.name);
        gateway.register({
          name,
          capability: capabilityFor(id, tool.name),
          description: `[插件「${pkg.name}」] ${tool.description}`,
          schema: jsonSchemaToZod(tool.inputSchema),
          handler: (args: any) => sandbox.call(id, pkg, tool.name, args),
        });
        registered.add(name);
      }
    }
    return Array.from(registered);
  }

  return { sync };
}
