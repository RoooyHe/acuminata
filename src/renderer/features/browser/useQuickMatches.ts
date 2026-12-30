import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api";
import { useBrowser } from "../../store";
import { readingPageSize } from "../../../shared/reading-list";
import { downloadPageSize } from "../../../shared/browser-search";
import { quickGroups, sources, type Source, type Scope } from "./quick-find-model";

const local = { networkMode: "always" as const, gcTime: 0, staleTime: 0, retry: false };

export function useQuickMatches(scope: Scope, term: string, page: number) {
  const { profileId, tabs, activeTabId } = useBrowser();
  const [keyword, setKeyword] = useState("");
  const want = (kind: Source) => scope === kind || (scope === "all" && !!term);
  const bookmarks = useQuery({
    ...local,
    queryKey: ["bookmarks", profileId, "quick"],
    queryFn: () => api.getBookmarks(undefined),
    enabled: want("bookmarks"),
  });
  const history = useQuery({
    ...local,
    queryKey: ["browserHistory", profileId, "quick"],
    queryFn: () => api.getBrowserHistory(),
    enabled: want("history"),
  });
  const collections = useQuery({
    ...local,
    queryKey: ["tabCollections", profileId, "quick"],
    queryFn: () => api.getTabCollections(profileId),
    enabled: want("collections"),
  });
  useEffect(() => {
    const timer = setTimeout(() => setKeyword(term), 160);
    return () => clearTimeout(timer);
  }, [term]);
  const readingQuery = {
    filter: "all" as const,
    search: keyword,
    page: scope === "reading" ? page : 0,
  };
  const reading = useQuery({
    ...local,
    queryKey: ["readingList", profileId, readingQuery, "quick"],
    queryFn: () => api.getReadingList(profileId, readingQuery),
    enabled: want("reading") && keyword === term,
  });
  const articles = keyword === term ? reading.data : undefined;
  const downloadPage = scope === "downloads" ? page : 0;
  const downloads = useQuery({
    ...local,
    queryKey: ["downloads", profileId, "quick", keyword, downloadPage],
    queryFn: () => api.searchDownloads(profileId, keyword, downloadPage),
    enabled: want("downloads") && keyword === term,
  });
  const jobs = keyword === term ? downloads.data : undefined;
  const groups = useMemo(
    () =>
      quickGroups(
        { scope, term },
        {
          tabs,
          active: activeTabId,
          bookmarks: bookmarks.data ?? [],
          history: history.data ?? [],
          collections: collections.data ?? [],
          articles: articles?.items ?? [],
          downloads: jobs?.items ?? [],
        },
      ),
    [
      tabs,
      activeTabId,
      bookmarks.data,
      history.data,
      collections.data,
      articles,
      jobs,
      term,
      scope,
    ],
  );
  function total(kind: Source) {
    if (kind === "reading") return articles?.total ?? 0;
    if (kind === "downloads") return jobs?.total ?? 0;
    return groups[kind].length;
  }
  const results =
    scope === "all"
      ? sources.flatMap((k) => (!term && k === "commands" ? groups[k] : groups[k].slice(0, 4)))
      : scope === "reading" || scope === "downloads"
        ? groups[scope]
        : groups[scope].slice(page * readingPageSize, (page + 1) * readingPageSize);
  const pages =
    scope === "all"
      ? 1
      : Math.ceil(total(scope) / (scope === "downloads" ? downloadPageSize : readingPageSize));
  const loading =
    (want("reading") && (keyword !== term || reading.isPending)) ||
    (want("downloads") && (keyword !== term || downloads.isPending)) ||
    bookmarks.isFetching ||
    history.isFetching ||
    collections.isFetching;
  const errors = (
    [
      ["bookmarks", bookmarks],
      ["history", history],
      ["collections", collections],
      ["reading", reading],
      ["downloads", downloads],
    ] as const
  ).filter(([kind, query]) => want(kind) && query.isError);

  return {
    results,
    pages,
    loading,
    errors,
    count: scope === "all" ? results.length : total(scope),
  };
}
