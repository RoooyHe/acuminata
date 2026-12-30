import { test, expect } from "vitest";
import { CatalogWorker } from "./worker.ts";
import { cursorKey } from "./targets.ts";
import { upgradeMetadataRules, userPackage } from "./hsck.ts";
import { saveMirrorProgress } from "./mirror.ts";
test("renaming the package and switching mirrors retain the same cursor namespace", () => {
  const before = "https://old.example/list",
    after = "https://new.example/list";
  const data = new Map<string, unknown>();
  data.set(JSON.stringify(["catalog", "1wck.ata", before]), {
    next: 7,
    added: 26,
    error: "offline",
    tries: 2,
  });
  const store = {
    readBrowserData: (_, key, fallback) => data.get(key) ?? fallback,
    writeBrowserData: (_, key, value) => data.set(key, value),
  };
  const pkg = { file: "hsck.ata", origin: "user", list: [{ url: before }] };
  expect(userPackage([{ ...pkg, file: "1wck.ata" }, pkg])).toBe(pkg);
  saveMirrorProgress(store, pkg, { list: [{ url: after }] }, "new.example", 2);
  for (const adapterFile of ["hsck.ata", "1wck.ata"])
    expect(data.get(cursorKey({ adapterFile, url: after }))).toMatchObject({
      next: 7,
      added: 26,
      error: "",
      tries: 0,
    });
  expect(data.has(cursorKey({ adapterFile: "other.ata", url: after }))).toBe(false);
});
test("mirror verification excludes manual loads and releases the worker on failure", async () => {
  const worker = new CatalogWorker({ readBrowserData: (_, key, fallback) => fallback }, () => {
    throw Error("unexpected network");
  });
  await expect(
    worker.withPausedSync(async () => {
      await expect(worker.manual(false)).rejects.toThrow("正在同步");
      await expect(worker.withPausedSync(async () => {})).rejects.toThrow("请先暂停同步");
      throw Error("verification failed");
    }),
  ).rejects.toThrow("verification failed");
  expect(worker.busy).toBe(false);
  await worker.withPausedSync(async () => {});
  worker.stop();
});
test("metadata upgrades preserve custom selectors and the selected mirror", () => {
  const custom = { field: "authors", selector: ".custom" };
  const template = {
    collect: [{ field: "authors", selector: ".default" }, { field: "tags" }, { field: "other" }],
    list: [
      { url: "https://old.example/a", collect: [{ field: "tags" }], repeatedCreditSuffix: true },
    ],
  };
  const pkg = { collect: [custom], list: [{ url: "https://new.example/a", collect: [custom] }] };
  upgradeMetadataRules(pkg, template);
  upgradeMetadataRules(pkg, template);
  expect(pkg.collect).toEqual([custom, { field: "tags" }]);
  expect(pkg.list).toEqual([
    {
      url: "https://new.example/a",
      collect: [custom, { field: "tags" }],
      repeatedCreditSuffix: true,
    },
  ]);
});
