// The old file name remains the on-disk namespace for catalog checkpoints.
export const HSCK_FILE = "hsck.ata";
export const HSCK_LEGACY_FILE = "1wck.ata";
export const HSCK_SITE = "666.1wck.cc";

export function isHsckFile(file: string) {
  return file === HSCK_FILE || file === HSCK_LEGACY_FILE;
}

// The settings UI also recognizes packages installed under a custom name.
export function isHsckInstalled(pkg: { file: string; sites: string[] }) {
  return pkg.file === HSCK_LEGACY_FILE || pkg.sites.includes(HSCK_SITE);
}
