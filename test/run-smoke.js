// Chromium releases its profile locks only after Electron exits on Windows.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

for (const script of ["smoke.electron.js", "smoke-recover.electron.js"]) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "acuminata-test-profile-"));
  try {
    const result = spawnSync(
      require("electron"),
      [path.join(__dirname, script), "--user-data-dir=" + profile],
      {
        stdio: "inherit",
      },
    );
    if (result.error) throw result.error;
    if (result.status !== 0) {
      console.error(script, "failed", result.status, result.signal);
      process.exitCode = result.status || 1;
      break;
    }
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}
