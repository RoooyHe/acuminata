const { matchBySites } = require("../../modules/adapters/parser.ts");
const { workPath, resolveGroup, preferredMirrorUrl } = require("../../modules/works/cluster.ts");
const { extractDomain, matchSite } = require("../../shared/site-match");
const { capabilityOptions } = require("../../modules/adapters/capabilities.ts");
function createPlayback({
  isLive,
  getWatchlist,
  getAdapters,
  profileId,
  read,
  write,
  titleFor,
  publishState,
}) {
  function playbackKey(url) {
    const watchlist = getWatchlist();
    const domain = extractDomain(url);
    const site = matchSite(url, watchlist);
    const { key } = resolveGroup(site?.domain, domain, watchlist, getAdapters());
    return JSON.stringify([key, workPath(url, getAdapters())]);
  }

  async function trackPlayback(tab, frame, generation, url, repaintLinkStatuses) {
    const key = playbackKey(url);
    const id = profileId();
    let lastPosition = -10;
    while (isLive(tab) && generation === tab.takeoverGeneration) {
      let progress;
      try {
        progress = await frame.executeJavaScript(`(() => {
          const video = document.querySelector("[data-acuminata-native-player]");
          if (!video) return null;
          return { position: video.currentTime, duration: video.duration, ended: video.ended };
        })()`);
      } catch {
        return;
      }
      if (!isLive(tab) || generation !== tab.takeoverGeneration) return;
      if (!progress) {
        tab.playbackState = "fallback";
        publishState();
        return;
      }
      if (
        Number.isFinite(progress.duration) &&
        progress.duration > 0 &&
        (progress.ended ||
          (progress.position >= 5 && Math.abs(progress.position - lastPosition) >= 3))
      ) {
        lastPosition = progress.position;
        const rows = read("playback", [], id);
        write(
          "playback",
          [
            { key, url, workId: tab.workId, title: titleFor(tab), ...progress },
            ...rows.filter((row) => playbackKey(row.url) !== key),
          ].slice(0, 500),
          id,
        );
        if (progress.ended || !rows.some((row) => playbackKey(row.url) === key)) {
          repaintLinkStatuses();
        }
        if (progress.ended) return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  return {
    playbackKey,
    trackPlayback,
    continueWatching: () =>
      read("playback", [])
        .filter((entry) => {
          const pkg = matchBySites(entry.url, getAdapters());
          return (
            !entry.ended &&
            entry.position >= 5 &&
            pkg?.format === "ata" &&
            !!capabilityOptions(pkg, "playerTakeover")
          );
        })
        .slice(0, 8)
        .map((entry) => ({
          ...entry,
          url: preferredMirrorUrl(entry.url, getAdapters()) || entry.url,
        })),
  };
}
module.exports = { createPlayback };
