const path = require("path");
const fs = require("fs");
const { toClientMessage } = require("../../shared/broadcast.ts");
const { parseAtaPackage } = require("../../modules/adapters/loader.ts");
const { HSCK_SITE } = require("../../shared/hsck.ts");
const {
  userPackage,
  mirrorPackage,
  upgradeMetadataRules,
} = require("../../modules/catalog/hsck.ts");
const { verifyMirror, saveMirrorProgress } = require("../../modules/catalog/mirror.ts");
function createCatalogPackages(
  { store, USER_ADAPTER_DIR, loadAdapterPackage, broadcastToRenderer },
  loadListEntries,
) {
  const readPackage = (file) => fs.readFileSync(path.join(USER_ADAPTER_DIR, file), "utf8");
  function upgrade(template) {
    const pkg = userPackage(store.getAdapters());
    if (pkg.sites?.[0] !== HSCK_SITE) throw new Error("请先启用 HSCK 站点包");
    const raw = upgradeMetadataRules(JSON.parse(readPackage(pkg.file)), parseAtaPackage(template));
    loadAdapterPackage(JSON.stringify(raw, null, 2), pkg.file);
  }
  async function switchMirror(domain) {
    const pkg = userPackage(store.getAdapters());
    const file = pkg.file;
    const original = readPackage(file);
    const next = mirrorPackage(JSON.parse(original), domain);
    const text = JSON.stringify(next, null, 2);
    parseAtaPackage(text);
    const matched = await verifyMirror(store, pkg, next, loadListEntries);
    if (!store.getAdapters().includes(pkg) || readPackage(file) !== original)
      throw new Error("站点包已变更，请重试");
    loadAdapterPackage(text, file);
    saveMirrorProgress(store, pkg, next, domain, matched.size);
    broadcastToRenderer(toClientMessage("catalogUpdated", {}));
  }
  return { upgrade, switchMirror };
}
module.exports = { createCatalogPackages };
