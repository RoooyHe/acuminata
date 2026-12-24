// Agent memory domain: conversations and their messages, learned memories, the
// pending-action queue, and the profile assembled from memories.
// 表结构由 `drizzle/` 下的迁移建（见 schema.ts）。

import { uuid, now } from "./ids.ts";
import { and, eq, desc, asc } from "drizzle-orm";
import { agentConversations, agentMessages, agentMemories, agentPendingActions } from "./schema.ts";

class AgentMemoryStore {
  db: any;
  emit: any;

  constructor(db, emit: any) {
    this.db = db;
    this.emit = emit || (() => {});
  }
  // ── Conversations ──────────────────────────────────────────────────────────

  createConversation(type, systemPrompt) {
    const id = uuid();
    this.db.write(
      this.db.orm.insert(agentConversations).values({
        id,
        type,
        system_prompt: systemPrompt || "",
        created_at: now(),
      }),
    );
    return id;
  }

  completeConversation(id, summary) {
    this.db.write(
      this.db.orm
        .update(agentConversations)
        .set({ summary: summary || "", completed_at: now() })
        .where(eq(agentConversations.id, id)),
    );
  }

  insertMessage(conversationId, round, role, content, toolCalls, toolCallId) {
    const id = uuid();
    this.db.write(
      this.db.orm.insert(agentMessages).values({
        id,
        conversation_id: conversationId,
        round,
        role,
        content: content || "",
        tool_calls: toolCalls ? JSON.stringify(toolCalls) : null,
        tool_call_id: toolCallId || null,
        created_at: now(),
      }),
    );
  }

  /**
   * 一段对话的消息，按写入顺序。`rowid` 是插入顺序：同一轮里 assistant 与它的 tool 结果
   * 时间戳可能相同，按时间排会乱序，而模型接口要求 tool 结果紧跟对应的 tool_calls。
   */
  getMessages(conversationId) {
    return this.db.all("SELECT * FROM agent_messages WHERE conversation_id = ? ORDER BY rowid", [
      conversationId,
    ]);
  }

  // ── Memories ───────────────────────────────────────────────────────────────

  upsertMemory(type, key, value, weight, sourceConvId, sourceReflection) {
    const existing = this.db.orm
      .select({ id: agentMemories.id, weight: agentMemories.weight })
      .from(agentMemories)
      .where(and(eq(agentMemories.type, type), eq(agentMemories.key, key)))
      .get();
    const nowTs = now();
    const stringValue = typeof value === "string" ? value : JSON.stringify(value);

    if (existing) {
      const newWeight = Math.min(1, Math.max(0, existing.weight * 0.7 + weight * 0.3));
      this.db.write(
        this.db.orm
          .update(agentMemories)
          .set({
            value: stringValue,
            weight: newWeight,
            updated_at: nowTs,
            source_reflection: sourceReflection || null,
          })
          .where(eq(agentMemories.id, existing.id)),
      );
    } else {
      this.db.write(
        this.db.orm.insert(agentMemories).values({
          id: uuid(),
          type,
          key,
          value: stringValue,
          weight,
          source_conversation_id: sourceConvId || null,
          source_reflection: sourceReflection || null,
          created_at: nowTs,
          updated_at: nowTs,
        }),
      );
    }
  }

  getMemoriesByType(type) {
    return this.db.orm
      .select()
      .from(agentMemories)
      .where(eq(agentMemories.type, type))
      .orderBy(desc(agentMemories.weight))
      .all();
  }

  getAllMemories() {
    return this.db.orm.select().from(agentMemories).orderBy(desc(agentMemories.updated_at)).all();
  }

  buildAgentProfile() {
    const memories = this.getAllMemories();
    const profile = {
      preferences: memories
        .filter((m) => m.type === "preference")
        .map((m) => ({ key: m.key, weight: m.weight, value: m.value })),
      antiPatterns: memories.filter((m) => m.type === "anti_pattern").map((m) => m.key),
      insights: memories
        .filter((m) => m.type === "insight")
        .map((m) => ({ key: m.key, value: m.value, weight: m.weight })),
      domainHealth: {},
      lastUpdated: memories.length > 0 ? Math.max(...memories.map((m) => m.updated_at || 0)) : null,
    };
    for (const m of memories.filter((m) => m.type === "domain_health")) {
      profile.domainHealth[m.key] = m.weight;
    }
    return profile;
  }

  // ── Pending Actions ────────────────────────────────────────────────────────

  insertPendingAction(conversationId, toolName, args) {
    const id = uuid();
    this.db.write(
      this.db.orm.insert(agentPendingActions).values({
        id,
        conversation_id: conversationId,
        tool_name: toolName,
        args: JSON.stringify(args),
        created_at: now(),
      }),
    );
    return id;
  }

  /**
   * 一轮分析拦下的一批待审批动作入队。有变更就广播一次队列现状，
   * 队列变化的可见性由 store 负责，调用方不再自己发事件。
   */
  insertPendingActions(conversationId, actions) {
    for (const a of actions || []) {
      this.insertPendingAction(conversationId, a.tool, a.args);
    }
    if (actions && actions.length > 0) {
      this.emit("agentPendingUpdated", { actions: this.getPendingActions() });
    }
  }

  getPendingActions() {
    return this.db.orm
      .select()
      .from(agentPendingActions)
      .where(eq(agentPendingActions.status, "pending"))
      .orderBy(asc(agentPendingActions.created_at))
      .all();
  }

  resolvePendingAction(id, status) {
    this.db.write(
      this.db.orm
        .update(agentPendingActions)
        .set({ status, resolved_at: now() })
        .where(eq(agentPendingActions.id, id)),
    );
  }

  /** 批量裁决待审批动作，并广播一次队列现状。 */
  resolvePendingActions(ids, status) {
    for (const id of ids || []) this.resolvePendingAction(id, status);
    this.emit("agentPendingUpdated", { actions: this.getPendingActions() });
  }
}

export { AgentMemoryStore };
