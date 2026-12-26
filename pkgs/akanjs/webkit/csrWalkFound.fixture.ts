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
  "a back from a page that fades, opened in place of a tab": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "none" },
      { name: "c", transition: "fade" },
      { name: "d", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/a" },
      { after: "rest", does: "replace", to: "/c" },
      { after: "rest", does: "back" },
    ],
  },
  "a link pressed in the step a replace was asked in": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "stack" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "replace", to: "/b" },
      { after: 0, does: "link", to: "/a" },
    ],
  },
  "an address written in the step the page was replaced in": {
    opensOn: "/d",
    pages: [
      { name: "c", transition: "stack" },
      { name: "d", transition: "none", cache: true },
    ],
    moves: [
      { after: "rest", does: "replace", to: "/c" },
      { after: "rest", does: "replace", to: "/d" },
      { after: 0, does: "shallow", query: "" },
    ],
  },
  "a kept tab that is in the stack twice": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "none", cache: true },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/d" },
      { after: "rest", does: "replace", to: "/a" },
    ],
  },
  "a replace on a page the browser can go forward from": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "none" },
      { name: "c", transition: "stack", sends: { by: "layoutGuard", how: "redirect", to: "/e", ms: 0 } },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: 30, does: "link", to: "/a" },
      { after: "rest", does: "back" },
      { after: "rest", does: "browserForward" },
    ],
  },
  "a tab in a layout that keeps, opened from outside it": {
    opensOn: "/b",
    pages: [
      { name: "b", transition: "none", isKept: true },
      { name: "d", transition: "none" },
      { name: "e", transition: "none", isKept: true },
    ],
    moves: [
      { after: "rest", does: "push", to: "/d" },
      { after: "rest", does: "replace", to: "/e" },
    ],
  },
  "a tab in a layout that keeps, which a guard of another opens": {
    opensOn: "/b",
    pages: [
      { name: "b", transition: "none", isKept: true, sends: { by: "guard", how: "replace", to: "/e", ms: 0 } },
      { name: "e", transition: "none", isKept: true },
    ],
    moves: [],
  },
  "a tab in a layout that keeps, opened on another server": {
    opensOn: "/c",
    pages: [
      { name: "b", transition: "none" },
      { name: "c", transition: "none", isKept: true },
      { name: "e", transition: "none", isKept: true },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: "rest", does: "switch", to: "/e" },
    ],
  },
  "an address written while the page on another server is on its way": {
    opensOn: "/c",
    pages: [
      { name: "c", transition: "stack" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "switch", to: "/d" },
      { after: 60, does: "shallow", query: "q=1" },
    ],
  },
  "a kept tab a link was opened over, opened again": {
    opensOn: "/d",
    pages: [
      { name: "b", transition: "none" },
      { name: "d", transition: "none", cache: true, layoutMs: 0 },
    ],
    moves: [
      { after: 0, does: "link", to: "/b" },
      { after: "rest", does: "push", to: "/d?q=1" },
    ],
  },
  "a link given up in the step it was pressed in": {
    opensOn: "/e",
    pages: [
      { name: "c", transition: "none" },
      { name: "e", transition: "none", drawMs: 0 },
    ],
    moves: [
      { after: 0, does: "launch", to: "/c" },
      { after: 0, does: "back" },
    ],
  },
  "a link whose page sends the visitor back to the one on screen": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "none", stackOn: "/a", sends: { by: "guard", how: "replace", to: "/c", ms: 0 } },
      { name: "c", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "shallow", query: "q=1" },
      { after: "rest", does: "link", to: "/b" },
    ],
  },
  "a back from a page about to redirect": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "none" },
      { name: "d", transition: "stack", sends: { by: "render", how: "redirect", to: "/e", ms: 307 } },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/d" },
      { after: 100, does: "back" },
    ],
  },
  "a tab pressed after a page that waits for a slide to end": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "stack" },
      { name: "c", transition: "none" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: 100, does: "push", to: "/d" },
      { after: 10, does: "push", to: "/a" },
    ],
  },
  "the page sliding in, pressed after one that waits for it": {
    opensOn: "/c",
    pages: [
      { name: "b", transition: "stack" },
      { name: "c", transition: "none" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: 100, does: "push", to: "/d" },
      { after: 10, does: "push", to: "/b" },
    ],
  },
  "a press in the step a guard sends the visitor on in": {
    opensOn: "/b",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "stack" },
      { name: "d", transition: "stack", sends: { by: "guard", how: "replace", to: "/e", ms: 0 } },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: 0, does: "launch", to: "/d" },
      { after: 10, does: "push", to: "/e" },
    ],
  },
  "a back to the page a link was opened over, after a press in the step the link's page left in": {
    opensOn: "/b",
    pages: [
      { name: "b", transition: "none" },
      { name: "c", transition: "none", stackOn: "/b", sends: { by: "guard", how: "replace", to: "/d", ms: 0 } },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "launch", to: "/c" },
      { after: 10, does: "replace", to: "/d" },
    ],
  },
};
