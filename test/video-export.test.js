const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ffmpeg = require("ffmpeg-static");
const { saveMediaCopy } = require("../src/main/media/local-copy.ts");
const { videoFilename, exportMp4 } = require("../src/main/media/video-export.ts");

async function run() {
  assert.equal(videoFilename(" 桌面演示：第一集 "), "桌面演示：第一集.mp4");
  assert.equal(videoFilename("片名: A/B?*<>|. "), "片名 A B.mp4");
  assert.equal(videoFilename("CON"), "_CON.mp4");
  assert.equal(videoFilename("短片.mp4"), "短片.mp4");
  assert.equal(videoFilename("..."), "视频.mp4");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ac-mp4-"));
  const runTool = (...args) =>
    execFileSync(ffmpeg, ["-nostdin", "-loglevel", "error", ...args], {
      cwd: root,
      windowsHide: true,
      encoding: "utf8",
    });
  try {
    runTool(
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=160x90:rate=24",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000",
      "-t",
      "3",
      "-pix_fmt",
      "yuv420p",
      "-c:v",
      "libx264",
      "-g",
      "24",
      "-c:a",
      "aac",
      "-f",
      "hls",
      "-hls_time",
      "1",
      "-hls_list_size",
      "0",
      "child.m3u8",
    );
    const sourceUrl = "https://fixture.test/root.m3u8";
    const fetch = async (url) => {
      const master = url === sourceUrl;
      const body = master
        ? Buffer.from("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=10000\nunused.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=100000\nchild.m3u8\n")
        : fs.readFileSync(path.join(root, path.basename(url)));
      return {
        status: 200,
        headers: {},
        finalUrl: master ? "https://fixture.test/redirect/index.m3u8" : url,
        body,
      };
    };
    const directory = path.join(root, "archive");
    await saveMediaCopy({ sourceUrl, directory, fetch, playbackOnly:true });
    const dest = path.join(root, videoFilename("演示：声音与画面"));
    fs.writeFileSync(dest, "do not overwrite");
    const { file, size } = await exportMp4(directory, dest);
    assert.equal(fs.readFileSync(dest, "utf8"), "do not overwrite");
    assert.equal(path.basename(file), "演示：声音与画面 (1).mp4");
    assert.equal(size, fs.statSync(file).size);
    assert.equal(fs.readFileSync(file).toString("ascii", 4, 8), "ftyp");
    const direct = path.join(root, "direct");
    await saveMediaCopy({
      sourceUrl: "https://fixture.test/plain.mp4",
      directory: direct,
      fetch: async (url) => ({
        status: 200,
        headers: {},
        finalUrl: url,
        body: fs.readFileSync(file),
      }),
    });
    const copy = await exportMp4(direct, path.join(root, "plain.mp4"));
    assert(copy.size > 0);
    const segment = fs.readdirSync(path.join(directory, "segments"))[0];
    fs.unlinkSync(path.join(directory, "segments", segment));
    await assert.rejects(exportMp4(directory, path.join(root, "missing.mp4")), /缺失/);
    assert(!fs.existsSync(path.join(root, "missing.mp4")));
    assert(!fs.readdirSync(directory).some((f) => f.startsWith("merge-")));
    // The published file must decode with both streams after removing every source.
    for (const f of fs.readdirSync(root))
      if (f.endsWith(".ts") || f.endsWith(".m3u8")) fs.unlinkSync(path.join(root, f));
    fs.rmSync(directory, { recursive: true, force: true });
    fs.rmSync(direct, { recursive: true, force: true });
    const result = runTool(
      "-xerror",
      "-i",
      file,
      "-map",
      "0:v:0",
      "-map",
      "0:a:0",
      "-progress",
      "pipe:1",
      "-f",
      "null",
      "-",
    );
    assert.match(result, /frame=72\b/);
    assert.match(result, /out_time=00:00:03\./);
    console.log(
      "MP4 passed: standalone 72 frames + audio, title, collisions, direct MP4 and missing segments",
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 });
  }
}
run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
