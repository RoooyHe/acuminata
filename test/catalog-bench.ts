// node test/catalog-bench.ts — synthetic data only. No network or persistent files.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { RecordStore } from "../agent/record-store.ts";
import { parseAtaPackage } from "../agent/adapters.ts";

const pkg = {
  ...parseAtaPackage(readFileSync("docs/adapters/hsck.ata", "utf8")),
  file: "1wck.ata",
};
const store = new RecordStore(":memory:", undefined, { adapters: [pkg] });
await store.init();
try {
  console.time("seed");
  store.db.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<300000)
    INSERT INTO catalog(url,identity,domain,title,fields,updatedAt)
    SELECT 'https://111.1xck.cc/v5/'||i||'-1-1.html','id'||i,'111.1xck.cc','video '||i,'{}',i FROM n;
    INSERT INTO metadata_jobs(url) SELECT url FROM catalog;
    INSERT INTO catalog_lists(url,category) SELECT url,'cat'||(rowid%3) FROM catalog;`);
  console.timeEnd("seed");
  for (const [page, search, category, total, first] of [
    [1, "", "", 300000, 300000],
    [6000, "", "", 300000, 50],
    [1, "299987", "", 1, 299987],
    [1, "", "cat1", 100000, 299998],
    [2000, "", "cat1", 100000, 148],
  ] as const) {
    const label = JSON.stringify({ page, search, category });
    console.time(label);
    const result = store.getCatalogPage({ page, category, search });
    console.timeEnd(label);
    assert.equal(result.total, total);
    assert.equal(result.rows.length, Math.min(total, 50));
    assert.equal(result.rows[0].title, "video " + first);
    assert.deepEqual(result.categories, ["cat0", "cat1", "cat2"]);
  }
  console.time("queue");
  assert.equal(store.metadataStats().pending, 300000);
  console.timeEnd("queue");
  assert.equal(store.indexMetadata(), 0);
  console.time("repeat backfill");
  assert.equal(store.indexMetadata(), 0);
  console.timeEnd("repeat backfill");
} finally {
  store.close();
}
