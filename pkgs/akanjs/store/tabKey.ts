import { pageStorage } from "../common/pageStorage";

/** The key a release before 4.0.1 kept a `persist` value of one tab under: the tab's mark stands where `persist` does now. */
export const tabKeyOf = (storageKey: string, mark = pageStorage("sessionStorage")?.getItem("akanjs.sessionKey")) =>
  storageKey.replace(".persist.", `.${mark}.`);
