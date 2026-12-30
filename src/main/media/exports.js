const { app, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const { videoFilename, exportMp4 } = require("./video-export.ts");
const { saveMediaCopy } = require("./local-copy.ts");
function createVideoExports({
  mainWindow,
  store,
  LOCAL_COPY_ROOT,
  isClosed,
  getProfile,
  sitePage,
  setBrowserMode,
}) {
  let localCopyQueue = Promise.resolve();
  // Share the download panel and byte counters across player and library exports.
  async function exportVideoJob({
    directory,
    sourceUrl,
    pageUrl,
    filename,
    profileId,
    fetch,
    playbackOnly = false,
  }) {
    const id = store.startDownload({
      source: "video",
      url: pageUrl,
      filename: path.basename(filename),
      profileId,
    }).id;
    let received = 0,
      last = 0;
    try {
      const saved = await saveMediaCopy({
        sourceUrl,
        directory,
        playbackOnly,
        fetch: async (url) => {
          if (isClosed()) throw new Error("应用已关闭");
          const response = await fetch(url);
          received += response.body.length;
          if (!isClosed() && Date.now() - last >= 500) {
            store.downloadProgress(id, received);
            last = Date.now();
          }
          return response;
        },
      });
      if (isClosed()) throw new Error("应用已关闭");
      const result = await exportMp4(saved.directory, filename);
      if (!isClosed())
        store.finishDownload(id, "completed", {
          filename: path.basename(result.file),
          savePath: result.file,
          totalBytes: result.size,
          receivedBytes: result.size,
        });
      return { ...saved, file: result.file };
    } catch (error) {
      if (!isClosed()) store.finishDownload(id, "failed", { receivedBytes: received });
      throw error;
    }
  }

  async function downloadPlayerVideo(request) {
    try {
      const selection = await dialog.showSaveDialog(mainWindow, {
        title: "保存独立视频",
        defaultPath: path.join(app.getPath("downloads"), videoFilename(request.title)),
        filters: [{ name: "MP4 视频", extensions: ["mp4"] }],
      });
      if (selection.canceled || !selection.filePath || isClosed()) return;
      const filename = /\.mp4$/i.test(selection.filePath)
        ? selection.filePath
        : selection.filePath + ".mp4";
      const run = async () => {
        const root = await fs.promises.mkdtemp(path.join(app.getPath("temp"), "acuminata-video-"));
        try {
          await exportVideoJob({
            ...request,
            playbackOnly: true,
            directory: path.join(root, "source"),
            filename,
          });
        } finally {
          await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
        }
      };
      const job = localCopyQueue.then(run);
      localCopyQueue = job.catch(() => {});
      await job;
    } catch (error) {
      if (!isClosed() && mainWindow && !mainWindow.isDestroyed()) {
        void dialog.showMessageBox(mainWindow, {
          type: "error",
          message: "视频下载失败",
          detail: String(error.message).replace(/https?:\/\/\S+/g, "视频源"),
        });
      }
    }
  }

  async function performSaveWorkLocalCopy(workId) {
    const detail = store.getWorkDetail(workId);
    if (!detail) throw new Error("作品不存在");
    const existing = store.getLocalCopy(workId);
    const directory = existing?.directory || path.join(LOCAL_COPY_ROOT, workId);
    if (existing && fs.existsSync(directory)) {
      const video = (await fs.promises.readdir(directory, { withFileTypes: true })).find(
        (f) => f.isFile() && /\.mp4$/i.test(f.name),
      );
      if (video)
        return { localCopy: existing, reused: true, file: path.join(directory, video.name) };
    }
    const latest = detail.visits[0];
    if (!latest) throw new Error("作品没有可保存的来源");
    let sourceUrl = existing?.sourceUrl || "";
    let pageUrl = latest.url;
    let title = latest.title || detail.work.title;
    const profileId = getProfile().id;
    const fetchMedia = sitePage.mediaFetcher();
    if (!fs.existsSync(path.join(directory, "source.json"))) {
      setBrowserMode("browser");
      const media = await sitePage.openForMedia(store.resolveOpenUrl(latest.url));
      sourceUrl = media.src;
      pageUrl = media.pageUrl;
      title = media.title || title;
    }
    const saved = await exportVideoJob({
      sourceUrl,
      directory,
      pageUrl,
      profileId,
      filename: path.join(directory, videoFilename(title)),
      fetch: (url) => fetchMedia(url, pageUrl),
    });
    if (isClosed()) throw new Error("应用已关闭");
    const localCopy =
      existing ||
      store.markLocalCopy(workId, {
        sourceUrl: saved.sourceUrl,
        directory: saved.directory,
      });
    return { localCopy, reused: false, file: saved.file };
  }

  function saveWorkLocalCopy(workId) {
    if (typeof workId !== "string" || !workId) {
      return Promise.reject(new Error("无效的作品 ID"));
    }
    const job = localCopyQueue.then(() => performSaveWorkLocalCopy(workId));
    localCopyQueue = job.catch(() => {});
    return job;
  }

  return { downloadPlayerVideo, saveWorkLocalCopy };
}
module.exports = { createVideoExports };
