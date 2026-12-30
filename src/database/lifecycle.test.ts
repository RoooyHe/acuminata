import { test, expect } from "vitest";
import { DatabaseLifecycle } from "./lifecycle.ts";
import { createCatalogOperations } from "./catalog-operations.ts";
import { RecordStore } from "./record-store.ts";

test("failed startup releases the handle and allows another initialization", async () => {
  const lifecycle = new DatabaseLifecycle();
  let handle;
  await expect(
    lifecycle.initialize(":memory:", undefined, (db) => {
      handle = db.sql;
      throw new Error("seed failed");
    }),
  ).rejects.toThrow("seed failed");
  expect(handle.open).toBe(false);
  await lifecycle.initialize(":memory:", undefined, (db) => expect(db.sql.open).toBe(true));
  lifecycle.close();
  lifecycle.close();
});

test("a failed visit update rolls back catalog and visit edits without broadcasting", async () => {
  const store = new RecordStore(":memory:");
  await store.init();
  try {
    const db = store.db;
    db.exec("CREATE TEMP TABLE edits (kind TEXT)");
    const events: string[] = [];
    const ops = createCatalogOperations(
      db,
      {
        edit: () => db.exec("INSERT INTO edits VALUES ('catalog')"),
        relatedRecords: () => [{ id: 1 }, { id: 2 }],
      } as any,
      {
        updateRecord(id) {
          if (id === 2) throw new Error("visit failed");
          db.exec("INSERT INTO edits VALUES ('visit')");
        },
      } as any,
      {} as any,
      (type) => events.push(type),
    );
    expect(() => ops.editCatalog("https://example.org", { rating: 4 })).toThrow("visit failed");
    expect(db.all("SELECT * FROM edits")).toEqual([]);
    expect(events).toEqual([]);
  } finally {
    store.close();
  }
});
