import template from "../../docs/adapters/hsck.ata?raw";
export { HSCK_FILE, isHsckInstalled } from "../shared/hsck.ts";
export const hsck = template;
export const mirrorCount = JSON.parse(template).sites.length;
