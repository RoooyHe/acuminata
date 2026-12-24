// 库文件的打开与坏库恢复（issue #54）：
//   · 首次运行（没有文件）照常空库启动
//   · 文件在但不是库（被截断 / 被别的东西写坏 / 读不出来）时挪开它、空库启动、带回备份路径
//   · 写立刻落盘：关掉再开，数据还在
import assert from "assert";
import { test } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { openDatabase } from "./db.ts";

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "acuminata-db-"));
}

async function run() {
  const dir = tmpDir();

  // 首次运行：没有文件也能开出可读的空库，且不报「损坏」。
  const freshPath = path.join(dir, "fresh.db");
  const fresh = await openDatabase(freshPath);
  assert.strictEqual(fresh.recovered, null, "首次运行没有损坏恢复");
  assert.strictEqual(fresh.scalar("SELECT count(*) FROM sqlite_master"), 0, "空库可读");
  fresh.exec("CREATE TABLE t (v TEXT)");
  fresh.run("INSERT INTO t VALUES (?)", ["甲"]);
  fresh.close();

  // 写立刻落盘：关掉再开，数据还在，不需要任何「保存」调用。
  const reopened = await openDatabase(freshPath);
  assert.strictEqual(reopened.recovered, null, "正常库不算损坏");
  assert.strictEqual(reopened.scalar("SELECT v FROM t"), "甲", "重新打开读到已写入的数据");
  reopened.close();

  // 整份导出（备份与测试播种用）能再被打开。
  const full = Buffer.from((await openDatabase(freshPath)).export());
  assert.ok(full.length > 0, "导出得到字节");
  const roundTripPath = path.join(dir, "roundtrip.db");
  fs.writeFileSync(roundTripPath, full);
  const roundTrip = await openDatabase(roundTripPath);
  assert.strictEqual(roundTrip.scalar("SELECT v FROM t"), "甲", "导出的字节能原样打开");
  roundTrip.close();

  // 坏文件：挪到旁边、空库启动、带回备份路径——窗口不能被一个坏文件卡住。
  const brokenPath = path.join(dir, "broken.db");
  fs.writeFileSync(brokenPath, "这不是一个 SQLite 文件");
  const recovered = await openDatabase(brokenPath);
  assert.ok(recovered.recovered, "损坏库带回恢复信息");
  assert.strictEqual(
    fs.readFileSync(recovered.recovered.backupPath, "utf8"),
    "这不是一个 SQLite 文件",
    "坏文件原样留档，没有被删",
  );
  assert.strictEqual(recovered.scalar("SELECT count(*) FROM sqlite_master"), 0, "空库可读");
  recovered.exec("CREATE TABLE t (v TEXT)");
  recovered.run("INSERT INTO t VALUES (?)", ["乙"]);
  recovered.close();

  const afterRecovery = await openDatabase(brokenPath);
  assert.strictEqual(afterRecovery.recovered, null, "恢复后写出的库不再算损坏");
  assert.strictEqual(afterRecovery.scalar("SELECT v FROM t"), "乙", "恢复后写的数据还在");
  afterRecovery.close();

  // 半截的库（保存中途被杀）：同样走恢复。
  const truncatedPath = path.join(dir, "truncated.db");
  fs.writeFileSync(truncatedPath, full.subarray(0, Math.floor(full.length / 2)));
  const truncated = await openDatabase(truncatedPath);
  assert.ok(truncated.recovered, "半截的库走恢复");
  assert.ok(fs.existsSync(truncated.recovered.backupPath), "半截库也留了备份");
  truncated.close();

  // 读不出来的文件（是个目录）：也走恢复，且不卡住启动。
  const unreadablePath = path.join(dir, "unreadable.db");
  fs.mkdirSync(unreadablePath);
  const unreadable = await openDatabase(unreadablePath);
  assert.ok(unreadable.recovered, "读不出来的文件也走恢复");
  unreadable.close();

  // 内存库：测试里最常用，不落文件。
  const memory = await openDatabase(":memory:");
  memory.exec("CREATE TABLE t (v TEXT)");
  memory.run("INSERT INTO t VALUES (?)", ["丙"]);
  assert.strictEqual(memory.scalar("SELECT v FROM t"), "丙", "内存库可读写");
  memory.close();

  console.log("db store tests passed");
}

test("db store", run);
