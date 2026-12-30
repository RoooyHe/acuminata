import { siteKeyFor, mirrorGroupFor } from "../works/cluster.ts";
import { rerank } from "../agent/analysis-pipeline.ts";
import { rank, compareRank, buildProfile } from "./rank.ts";
import type { WorkStore } from "../../database/works.ts";
import type { VisitStore } from "../../database/visits.ts";
import type { CandidateStore } from "../../database/candidates.ts";
import type { LibraryStore } from "../../database/library.ts";
import type { AgentMemoryStore } from "../../database/agent-memory.ts";
import type { RecommendationStore } from "../../database/recommendations.ts";

// All ranking modes use the same profile, mirror exclusions and rejection history.
export function createRankingService({
  works,
  visits,
  candidates,
  library,
  agent,
  recommendations,
  adapters,
}: {
  works: WorkStore;
  visits: VisitStore;
  candidates: CandidateStore;
  library: LibraryStore;
  agent: AgentMemoryStore;
  recommendations: RecommendationStore;
  adapters: any[];
}) {
  function rankingContext(metadata) {
    const keys = works.listAllWorkKeys();
    const profile = buildProfile({
      works: works.listScoredWorks(),
      keys,
      sites: visits.getSiteAffinity(),
      memories: agent.getAllMemories(),
    });
    // Opening a mirror and rating it must also affect candidates on the current domain.
    const seenUrls = new Set<string>();
    const preferences = new Map<string, number>();
    for (const visit of visits.rankingVisits()) {
      if (seenUrls.has(visit.url)) continue;
      const urls = new Set<string>([visit.url]);
      try {
        const link = new URL(visit.url);
        for (const domain of mirrorGroupFor(visit.matchedRule, adapters)) {
          link.hostname = domain;
          urls.add(link.href);
        }
      } catch {
        /* keep legacy URLs verbatim */
      }
      for (const url of urls) seenUrls.add(url);
    }
    const interests = new Map<string, number>();
    for (const item of candidates.ratedEntries()) {
      if (item.rating === 3) continue;
      const weight = item.rating - 3;
      for (const { category } of candidates.categoriesFor([item.url])) {
        const key = JSON.stringify([siteKeyFor(item.domain, adapters), category]);
        preferences.set(key, (preferences.get(key) || 0) + weight);
      }
      for (const kind of ["authors", "tags"])
        for (const value of item[kind]) {
          const key = JSON.stringify([kind, value]);
          interests.set(key, (interests.get(key) || 0) + weight);
        }
    }
    const declined = new Set(recommendations.list(-1, 10000).map((r) => library.identity(r.url)));
    const allowed = (url) => !declined.has(library.identity(url));
    return {
      profile,
      options: {
        seenUrls,
        preferences,
        interests,
        allowed,
        adapters,
        seenKeys: keys.map((k) => `${k.kind}:${k.value}`),
        metadata: metadata || {},
      },
    };
  }

  function rankedPool(metadata) {
    const { profile, options } = rankingContext(metadata);
    return rank(candidates.rankingPool(), profile, options);
  }

  async function rankedBatches(metadata) {
    const { profile, options } = rankingContext(metadata);
    const best: any[] = [];
    for (const batch of candidates.rankingBatches()) {
      best.push(...rank(batch, profile, options));
      best.sort(compareRank);
      if (best.length > 50) best.length = 50;
      // Close each SQLite iterator before allowing playback and sync writes.
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    return best;
  }

  async function rankInBackground(metadata?: any) {
    return recommendations.replacePending(await rankedBatches(metadata));
  }

  function rankCandidates(metadata?: any) {
    return recommendations.replacePending(rankedPool(metadata));
  }

  async function rankWithAgent(providers) {
    const original = await rankedBatches({});
    if (!original.length) return { count: recommendations.replacePending([]), model: false };
    const order = await rerank(providers, original);
    // The library may change while the model is running. Never apply a stale order.
    const current = await rankedBatches({});
    if (
      !order ||
      original.length !== current.length ||
      original.some((r, i) => r.url !== current[i].url || r.score !== current[i].score)
    )
      return { count: recommendations.replacePending(current), model: false };
    const rows = order.map((id, i) => ({ ...current[id], score: order.length - i }));
    return { count: recommendations.replacePending(rows), model: true };
  }
  return { rankCandidates, rankInBackground, rankWithAgent };
}
