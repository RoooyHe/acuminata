// Contract assertion: the channels preload exposes and the handlers the
// dispatcher registers must match exactly, in both directions. They are two
// handwritten lists; this test is what keeps them from drifting apart.

const assert = require("assert");
const { createIPCDispatcher } = require("../src/main/ipc/dispatcher.ts");
assert.strictEqual(createIPCDispatcher, require("../src/main/ipc/register.ts").createIPCDispatcher);
const { loadPreloadRoutes } = require("./preload-routes");

// Compare two channel lists; returns the two one-sided differences.
function channelDiff(exposed, registered) {
  const e = new Set(exposed);
  const r = new Set(registered);
  return {
    exposedNotRegistered: [...e].filter((c) => !r.has(c)),
    registeredNotExposed: [...r].filter((c) => !e.has(c)),
  };
}

function assertChannelsConsistent(exposed, registered) {
  const { exposedNotRegistered, registeredNotExposed } = channelDiff(exposed, registered);
  if (exposedNotRegistered.length || registeredNotExposed.length) {
    throw new Error(
      "IPC channel contract violated:\n" +
        `  exposed but no handler: ${exposedNotRegistered.join(", ") || "(none)"}\n` +
        `  handler but not exposed: ${registeredNotExposed.join(", ") || "(none)"}`,
    );
  }
}

// ── Real lists ───────────────────────────────────────────────────────────────

const { routes } = loadPreloadRoutes();
for (const key of ["name", "channel"]) {
  assert.strictEqual(
    new Set(routes.map((route) => route[key])).size,
    routes.length,
    "duplicate IPC " + key,
  );
}
const exposedInvokeChannels = routes.filter((r) => r.invoke).map((r) => r.channel);

const registeredChannels = [];
// Fake ipcMain: records whatever the real dispatcher registers. Registration must not perform database reads.
createIPCDispatcher({ handle: (channel) => registeredChannels.push(channel) }, {}, {});

assert.deepStrictEqual(
  channelDiff(exposedInvokeChannels, registeredChannels),
  { exposedNotRegistered: [], registeredNotExposed: [] },
  "preload route table and dispatcher handlers must match",
);
assert.strictEqual(
  new Set(registeredChannels).size,
  registeredChannels.length,
  "duplicate IPC handler",
);
assert.ok(registeredChannels.length > 0, "dispatcher registered no handlers");
assert.ok(
  exposedInvokeChannels.includes("works:save-local-copy"),
  "preload does not expose the local-copy save route",
);

// ── The assertion really fails in both directions ────────────────────────────

assert.throws(
  () => assertChannelsConsistent(["a", "b"], ["a"]),
  /exposed but no handler: b/,
  "exposed-but-not-registered must fail",
);

assert.throws(
  () => assertChannelsConsistent(["a"], ["a", "b"]),
  /handler but not exposed: b/,
  "registered-but-not-exposed must fail",
);

console.log(
  `ipc-contract: ${exposedInvokeChannels.length} channels consistent; both mismatch directions fail`,
);
