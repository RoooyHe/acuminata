const { log } = require("../logger.ts");
const { toClientMessage } = require("../../shared/broadcast.ts");
function createPlaybackProxy(clash, applyProxy, broadcastToRenderer) {
  // ── Clash 内核：播放时挑最快的节点 ───────────────────────────────────────────
  // 开始播放（站点页或我们自己的播放器取到第一份清单）就测一遍全部节点，切到延迟最低的。
  // 内核没起就什么都不做；测速与切换都只发生在后台，播放不等它。

  let autoPickTimer = null;
  let autoPicking = false;

  function scheduleAutoPick() {
    if (!clash || !clash.running || autoPickTimer || autoPicking) return;
    autoPickTimer = setTimeout(async () => {
      autoPickTimer = null;
      autoPicking = true;
      try {
        const picked = await clash.pickFastest();
        log.info("clash:auto-pick", { current: picked.current });
        broadcastToRenderer(toClientMessage("clashUpdated", {}));
      } catch (e) {
        log.warn("clash:auto-pick-failed", { error: e.message });
      } finally {
        autoPicking = false;
      }
    }, 500);
  }

  return {
    scheduleAutoPick,
    clash: {
      status: () => clash.status(),
      load: async (source) => {
        await clash.load(source);
        await clash.start();
        applyProxy();
        return clash.status();
      },
      start: async () => {
        await clash.start();
        applyProxy();
        return clash.status();
      },
      stop: () => {
        clash.stop();
        applyProxy();
        return clash.status();
      },
      test: () => clash.testDelays(),
      select: async (name) => {
        await clash.select(name);
        return clash.status();
      },
      setCorePath: (corePath) => {
        clash.setCorePath(corePath);
        return clash.status();
      },
    },
  };
}
module.exports = { createPlaybackProxy };
