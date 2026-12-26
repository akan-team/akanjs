import type { Walk } from "./csrWalkPlan.fixture";

/** The smallest walk of each fault the random ones have found, by what the visitor does in it. */
export const foundWalks: { [visit: string]: Walk } = {
  "a link opens its page over one that leaves by itself, which leaves once the visitor is back": {
    opensOn: "/d",
    pages: [
      { name: "b", transition: "stack" },
      { name: "d", transition: "stack", sends: { by: "effect", how: "replace", to: "/e", ms: 43 } },
      { name: "e", transition: "stack" },
    ],
    moves: [{ after: 0, does: "link", to: "/b" }],
  },
};
