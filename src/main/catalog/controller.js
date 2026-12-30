const { CatalogWorker } = require("../../modules/catalog/worker.ts");
const { createListLoader } = require("./list-loader");
const { createCatalogPackages } = require("./packages");
function createCatalogController(deps) {
  const loadListEntries = createListLoader(deps.store, () => catalogWorker.stopped, deps.partition);
  const catalogWorker = new CatalogWorker(deps.store, loadListEntries);
  const packages = createCatalogPackages(deps, loadListEntries);
  async function catalogControl(action, domain) {
    if (action === "scope") catalogWorker.setScope(domain);
    if (action === "check" || action === "retry") catalogWorker.request(action);
    if (action === "start" || action === "pause") catalogWorker.set(action === "start");
    if (action === "upgrade") packages.upgrade(domain);
    if (action === "switch")
      await catalogWorker.withPausedSync(() => packages.switchMirror(domain));
    return catalogWorker.status();
  }

  return {
    stop: () => catalogWorker.stop(),
    fetchCandidates: (resume) => catalogWorker.manual(resume),
    catalogControl,
  };
}
module.exports = { createCatalogController };
