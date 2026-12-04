import { sibling } from "./selftest1.js";

export { sibling };
export const later = () => import("./selftest2.js");
