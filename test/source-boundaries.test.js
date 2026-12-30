// Inspect static dependencies without loading Electron or executing injected scripts.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { isBuiltin } = require("node:module");
const path = require("node:path");
const { parsers } = require("prettier/plugins/typescript");

const root = path.resolve(__dirname, "..");
const allowed = {
  renderer: ["renderer", "shared"],
  shared: ["shared"],
  injected: ["injected"],
  preload: ["shared", "preload"],
  database: ["database", "modules", "shared", "injected"],
  modules: ["modules", "database", "shared", "injected"],
  main: ["main", "database", "modules", "shared", "injected"],
};

function* imports(node) {
  if (!node || typeof node !== "object") return;
  if (node.source?.type === "Literal" && /^(Import|Export)/.test(node.type)) {
    yield node.source.value;
  }
  if (
    node.type === "CallExpression" &&
    node.callee.name === "require" &&
    node.arguments[0]?.type === "Literal"
  )
    yield node.arguments[0].value;
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const child of value) if (child?.type) yield* imports(child);
    } else if (value?.type) yield* imports(value);
  }
}

function check(file, id) {
  const layer = file.split("/")[1];
  const message = file + " may not import " + id;
  const target = id.replace(/^@(shared|modules)\//, "src/$1/");
  if (target.startsWith(".") || target.startsWith("src/")) {
    const dest = target.startsWith(".")
      ? path.posix.join(path.posix.dirname(file), target)
      : target;
    if (layer === "renderer" && /^(build\/icon.png|docs\/adapters\/hsck\.ata\?raw)$/.test(dest))
      return;
    assert.ok(dest.startsWith("src/") && allowed[layer].includes(dest.split("/")[1]), message);
    if (layer === "database")
      assert.doesNotMatch(
        dest,
        /^src\/modules\/(agent\/(providers|analysis-pipeline)|metadata\/tags\/minimax)\b/,
        message,
      );
    return;
  }
  if (!["main", "preload"].includes(layer)) assert.doesNotMatch(id, /^electron(\/|$)/, message);
  if (["renderer", "shared", "injected"].includes(layer)) {
    assert.ok(!isBuiltin(id), message);
    assert.doesNotMatch(id, /^(better-sqlite3|drizzle-orm)(\/|$)/, message);
  }
}

let count = 0;
for (const entry of fs.globSync("src/**/*.{ts,tsx,js}", { cwd: root })) {
  const file = entry.replaceAll("\\", "/");
  if (/\.test\.[jt]sx?$/.test(file)) continue;
  assert.ok(Object.hasOwn(allowed, file.split("/")[1]), file);
  const ast = parsers.typescript.parse(fs.readFileSync(path.join(root, file), "utf8"), {
    filepath: file,
  });
  for (const id of imports(ast)) check(file, id);
  count++;
}
assert.ok(count > 0);
console.log("source-boundaries: checked", count, "source files");
