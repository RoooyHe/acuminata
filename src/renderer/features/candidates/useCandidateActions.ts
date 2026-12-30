import { useState } from "react";
import { api, useCandidates } from "../../api";
import { useUi } from "../../store";

type CandidateAction =
  | [op: "agent" | "next" | "fetch" | "clear" | "rank" | "clearRecs"]
  | [op: "accept" | "reject" | "remove", id: string];

export function useCandidateActions() {
  const { data: candidates = [] } = useCandidates();
  const notify = useUi((s) => s.notify);

  const directory = useUi((s) => s.candidateView === "catalog");
  const setView = useUi((s) => s.setCandidateView);
  const setStatus = useUi((s) => s.setRecommendationStatus);
  const [operation, setOperation] = useState<CandidateAction[0] | null>(null);
  // 按分组筛选：候选来自不同站点/列表页，条目多了以后只看一组。
  const [group, setGroup] = useState("all");
  const groups = Array.from(
    new Set(candidates.map((c) => c.groupLabel || c.domain).filter(Boolean)),
  ) as string[];
  const visible =
    group === "all" ? candidates : candidates.filter((c) => (c.groupLabel || c.domain) === group);

  const run = async (...[op, id]: CandidateAction) => {
    setOperation(op);
    try {
      if (op === "clearRecs") {
        if (!confirm("清空全部推荐？已接受和已拒绝的反馈记录也会删除，已加入的访问会保留。"))
          return;
        await api.clearRecommendations();
        setStatus("all");
        notify("推荐已清空");
      } else if (op === "accept" || op === "reject") {
        const result =
          op === "accept" ? await api.acceptRecommendation(id) : await api.rejectRecommendation(id);
        if (!result) return notify("这条推荐已更新，请查看最新列表", "error");
        notify(op === "accept" ? "已接受并置顶这条访问" : "已拒绝推荐");
      } else if (op === "remove") {
        await api.removeCandidate(id);
      } else if (op === "fetch" || op === "next") {
        const res = await api.fetchCandidates(op === "next");
        if (res.failures && res.failures.length) {
          notify(`抓取失败：${JSON.stringify(res.failures[0])}`, "error");
        } else {
          notify(
            res.fetched
              ? `同步 ${res.fetched} 页，新增候选 ${res.inserted} 条，更新 ${res.updated} 条，可续采 ${res.remaining} 个分类`
              : op === "next"
                ? "没有待续采的分类"
                : "请先在设置里登记带列表的站点",
          );
        }
      } else if (op === "clear") {
        if (!confirm("清空所有候选？作品目录和现有推荐会保留。")) return;
        await api.clearCandidates();
        notify("候选已清空");
      } else {
        if (op === "agent") {
          if (
            !confirm(
              "将最多 20 条候选的标题、本地分数和推荐理由（可能包含作者、标签与兴趣）发给已配置的模型重排？",
            )
          )
            return;
          const result = await api.rankWithAgent();
          notify(
            result.model
              ? `AI 已重排 ${Math.min(result.count, 20)} 条候选`
              : result.count
                ? "模型未返回有效排序，已保留本地推荐"
                : "暂无可推荐作品",
          );
        } else {
          const count = await api.rankCandidates();
          notify(count > 0 ? `已生成 ${count} 条推荐` : "暂无可推荐的作品");
        }
        setView("recommendations");
        setStatus("all");
      }
    } catch (e) {
      notify(String((e as Error)?.message || e), "error");
    } finally {
      setOperation(null);
    }
  };

  return { candidates, busy: operation !== null, operation, group, setGroup, groups, visible, run };
}
