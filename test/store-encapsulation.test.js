// Contract assertion for issue #23/#25: the store's public interface is its real
// interface. The composition root (src/main/index.ts) and the IPC layer
// (src/main/ipc/dispatcher.ts) may only call named RecordStore methods — never
// private SQL helpers, event emission, or the domain stores behind the facade.
// This test is what keeps the SQL escape hatch from being reopened.

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const CALLERS = [
  "src/modules/agent/conversations.ts",
  "src/modules/agent/approvals.ts",
  "src/modules/agent/tools/runner.ts",
  ...fs.globSync("src/main/**/*.{js,ts}", { cwd: ROOT }),
];
const PRIVATE =
  /\bstore\.(?:db|broadcast|lifecycle|selection|catalog|ranking)\b|\._(?:dbAll|dbGet|dbGetScalar|dbRun|emit|migrate|seedDefaults|markDirty|onDirty|watchers|sweepOrphanWorks|findVisitByPath|siteRules)\b|\bstore\._(?:settings|sites|works|visits|candidates|agent|recommendations|library|bookmarks|downloads|profiles)\b/;

for (const file of CALLERS) {
  const text = fs.readFileSync(path.join(ROOT, file), "utf8");
  const hit = text.match(PRIVATE);
  assert.ok(!hit, `${file} reaches into a RecordStore private member: ${hit && hit[0]}`);
}

console.log(`store-encapsulation: ${CALLERS.join(", ")} use only the store's named interface`);
