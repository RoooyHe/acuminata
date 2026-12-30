import { HSCK_FILE, HSCK_LEGACY_FILE, HSCK_SITE, isHsckFile } from "../../shared/hsck.ts";

export const legacyHosts = [
  "111.9997hsck.cc",
  "111.9977hsck.cc",
  "111.1pck.cc",
  "222.1qck.cc",
  "444.1rck.cc",
  "111.1tck.cc",
  "111.1vck.cc",
];
export const workPathPattern = /^\/v5\/\d+-\d+-\d+\.html$/;
export const listPathPattern = /^\/vodtype\/(\d+)(?:-(\d+))?\.html$/;
export const aggregatePath = /^\/vodtype\/[1-4]\.html$/;
export const pageSize = 40;
export const workUrlLike = "https://%/v5/%.html";
export const workPathGlob = "/v5/[0-9]*-[0-9]*-[0-9]*.html";

export function metadataDomains(adapters) {
  return (
    adapters.find((p) => p.format === "ata" && isHsckFile(p.file) && p.sites?.includes(HSCK_SITE))
      ?.sites ?? []
  );
}

export function userPackage(adapters) {
  const file = adapters.some((p) => p.file === HSCK_FILE) ? HSCK_FILE : HSCK_LEGACY_FILE;
  const pkg = adapters.find((p) => p.file === file && p.origin === "user");
  if (!pkg) throw new Error("请先启用 HSCK 站点包");
  return pkg;
}

export function selectLists(all) {
  const paths = new Set(all.filter((t) => isHsckFile(t.adapterFile)).map((t) => t.url));
  return all.filter(
    (t) =>
      !isHsckFile(t.adapterFile) ||
      !aggregatePath.test(new URL(t.url).pathname) ||
      ![7, 8, 9, 10, 15, 21, 22, 26].every((id) =>
        paths.has(new URL("/vodtype/" + id + ".html", t.url).href),
      ),
  );
}

export function mirrorPackage(original: any, domain: string) {
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+\.[a-z]{2,24}$/i.test(domain) || domain.length > 253)
    throw new Error("无效域名");
  if (original.version !== 1 || original.sites?.[0] !== HSCK_SITE || !original.list?.length)
    throw new Error("需要 1wck 站点包");
  const sites = [...new Set<string>([...original.sites, domain])];
  if (
    original.mirrors &&
    (original.mirrors.length !== 1 ||
      original.sites.some((site) => !original.mirrors[0].includes(site)))
  )
    throw new Error("切换地址需指定单一镜像组");
  const { mirrors, openDomains, ...base } = original;
  const replace = (raw: string) => raw.replace(/^https:\/\/[^/]+/, "https://" + domain);
  return {
    ...base,
    sites,
    openDomain: domain,
    gate: {
      target: "url",
      regex: "^https://[^/?#]+/v5/\\d+-\\d+-\\d+\\.html(?:[?#].*)?$",
    },
    list: original.list.map((l) => ({ ...l, url: replace(l.url), pageUrl: replace(l.pageUrl) })),
  };
}

export function upgradeMetadataRules(raw, template) {
  const merge = (rules, defaults) => [
    ...(rules || []),
    ...defaults.filter(
      (d) => ["authors", "tags"].includes(d.field) && !rules?.some((r) => r.field === d.field),
    ),
  ];
  raw.collect = merge(raw.collect, template.collect);
  for (const list of raw.list) {
    const base = template.list.find((t) => new URL(t.url).pathname === new URL(list.url).pathname);
    if (!base) continue;
    list.collect = merge(list.collect, base.collect);
    if (base.repeatedCreditSuffix) list.repeatedCreditSuffix = true;
  }

  return raw;
}
