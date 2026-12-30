const path = require("path");
const fs = require("fs");
const { parseAtaPackage } = require("../../modules/adapters/loader.ts");
/** 文件名只留安全的字符，且必须落在用户目录里。 */
function safePackageFileName(name) {
  const base = String(name || "")
    .split(/[\\/]/)
    .pop()
    .trim();
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^\.+/, "");
  if (!cleaned || cleaned === ".ata") throw new Error("文件名不合法");
  return cleaned.endsWith(".ata") ? cleaned : cleaned + ".ata";
}

function createAdapterPackages({ USER_ADAPTER_DIR, store, onChange }) {
  function publish() {
    onChange();
    return store.getAdapterPackages();
  }
  function packagePath(fileName) {
    const requested = String(fileName || "")
      .split(/[\\/]/)
      .pop()
      .trim();
    if (!requested.endsWith(".ata")) throw new Error("只能编辑 .ata 包");
    const file = safePackageFileName(fileName);
    return { file, target: path.join(USER_ADAPTER_DIR, file) };
  }

  function readAdapterPackage(fileName) {
    const { file, target } = packagePath(fileName);
    if (!fs.existsSync(target)) throw new Error(`找不到用户包 ${file}`);
    return fs.readFileSync(target, "utf8");
  }

  function writeAdapterPackage(fileName, text) {
    const { file, target } = packagePath(fileName);
    // 先校验，避免把当前正在使用的包写成不可加载的内容。
    parseAtaPackage(text);
    fs.mkdirSync(USER_ADAPTER_DIR, { recursive: true });
    const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(temporary, text, "utf8");
      fs.renameSync(temporary, target);
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
    return file;
  }

  function loadAdapterPackage(text, fileName) {
    const pkg = parseAtaPackage(text);
    const file = safePackageFileName(fileName || pkg.name);
    writeAdapterPackage(file, text);
    store.reloadAdapters();
    store.setAdapterPackageEnabled(file, true);
    return publish();
  }

  function saveAdapterPackage(fileName, text) {
    const file = writeAdapterPackage(fileName, text);
    store.reloadAdapters();
    return publish();
  }

  function setAdapterPackageEnabled(file, enabled) {
    store.setAdapterPackageEnabled(file, enabled);
    return publish();
  }

  function removeAdapterPackage(file) {
    const name = safePackageFileName(file);
    const target = path.join(USER_ADAPTER_DIR, name);
    if (fs.existsSync(target)) fs.unlinkSync(target);
    store.reloadAdapters();
    return publish();
  }

  /** 重新读一遍适配器目录（仓库里的包改了、用户自己放了文件）。 */
  function reloadAdapters() {
    store.reloadAdapters();
    return publish();
  }

  return {
    loadAdapterPackage,
    readAdapterPackage,
    saveAdapterPackage,
    removeAdapterPackage,
    setAdapterPackageEnabled,
    reloadAdapters,
  };
}
module.exports = { createAdapterPackages };
