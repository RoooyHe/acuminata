// Shared AI provider construction. The dedicated MiniMax tag client in
// src/modules/metadata/tags/minimax.ts uses fetch directly and is outside this factory check.
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");

function read(p) {
  return fs.readFileSync(p, "utf8");
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

// 1. One provider instance for the whole repo, in src/main/index.ts only.
const scanned = walk(path.join(ROOT, "src")).filter(
  (p) => /\.[jt]sx?$/.test(p) && !/\.test\.[jt]sx?$/.test(p),
);
const providerCallers = scanned
  .filter((p) => path.basename(p) !== "providers.ts")
  .filter((p) => read(p).includes("createAIProviders("))
  .map((p) => path.relative(ROOT, p).replace(/\\/g, "/"));
assert.deepStrictEqual(
  providerCallers,
  ["src/main/index.ts"],
  "exactly one runtime provider instance (src/main/index.ts) may exist",
);

// Keep prompt text in prompts.ts, including the approval follow-up.
const callers = [
  ...fs.globSync("src/main/ipc/*.ts", { cwd: ROOT }),
  "src/modules/agent/conversations.ts",
  "src/modules/agent/approvals.ts",
];
for (const file of callers) {
  assert.ok(
    !/["']?\brole["']?\s*:\s*["'](?:system|user|assistant|tool)["']/.test(
      read(path.join(ROOT, file)),
    ),
    file + " must build model messages via src/modules/agent/prompts.ts",
  );
}

console.log("egress-contract: shared provider factory and prompt checks passed");
