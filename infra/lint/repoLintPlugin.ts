import { noFixedWaitBeforeExpect } from "./fixedWait";
import fixedWaits from "./fixedWaits.json";

//? Rules for this repository alone: `@akanjs/devkit/lint/plugin` ships with devkit, so each rule there is every app's.
export default {
  meta: { name: "repo" },
  rules: {
    "no-fixed-wait-before-expect": noFixedWaitBeforeExpect(
      process.env.AKAN_FIXED_WAITS === "all" ? {} : (fixedWaits as Record<string, number>),
    ),
  },
};
